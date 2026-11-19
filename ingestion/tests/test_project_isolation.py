"""Ticket 07 (D-74): per-project isolation, driven through ``run_sync`` on the shared engine.

A GitLab project or Confluence space that cannot be listed after retries keeps all its documents
(no Tombstones), is recorded ``stale`` in the sync state with its last good sync, and writes one
``RAG_INGEST_PROJECT_STALE`` log line (alarmed through a metric filter). The other projects sync
and the run stays complete, so the Source Watermark advances with ``partial = true``. The next run
tries the project again; once it reads, the stale record goes and the next commit clears
``partial``. When every allowlisted project fails, the run still fails closed.
"""
from __future__ import annotations

import base64
import email.message
import io
import json
import unittest
import urllib.error
import urllib.parse
from unittest import mock

from common import engine
from common.lease import DynamoSourceLease
from common.retry import RetryPolicy
from confluence_export import content as confluence_content
from confluence_export.adapter import ConfluenceAdapter
from confluence_export.confluence_client import ConfluenceHttpSource
from gitlab_export import content, manifest
from gitlab_export.adapter import GitLabAdapter
from common.engine import SourceUnavailable
from gitlab_export.gitlab_client import GitLabHttpSource
from tests.test_engine import Exact, Kb, Store
from tests.test_source_record import FakeControlTable

OK, BROKEN = "team/ok", "team/broken"
OK_KEY = content.s3_key_for(OK, "a.md")
BROKEN_KEY = content.s3_key_for(BROKEN, "b.md")
LAST_SNAPSHOT = "2026-11-17T03:00:00Z"


def _resp(body, headers=None):
    msg = email.message.Message()
    for k, v in (headers or {}).items():
        msg[k] = v

    class FakeResp:
        def read(self):
            return json.dumps(body).encode("utf-8")

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    FakeResp.headers = msg
    return FakeResp()


class FakeGitLabApi:
    """``projects`` maps project -> {path: raw bytes}. A project in ``failing`` answers every
    request with that HTTP status (404 = renamed or access revoked; 503 = API error). The HEAD SHA
    follows the files; compare answers 404, so a moved HEAD walks the tree (D-77)."""

    def __init__(self, projects, failing=None):
        self.projects = projects
        self.failing = dict(failing or {})
        self.project_reads: list[str] = []

    def urlopen(self, req, timeout=None):  # noqa: ARG002
        url = req.full_url
        project = next(p for p in self.projects if f"/projects/{urllib.parse.quote(p, safe='')}" in url)
        if url.endswith(f"/projects/{urllib.parse.quote(project, safe='')}"):
            self.project_reads.append(project)
        if project in self.failing:
            raise urllib.error.HTTPError(url, self.failing[project], "error", email.message.Message(), io.BytesIO(b""))
        files = self.projects[project]
        if "/repository/branches/" in url:
            return _resp({"name": "main", "commit": {"id": f"sha-{sorted(files.items())!r}"}})
        if "/repository/compare" in url:
            raise urllib.error.HTTPError(url, 404, "not found", email.message.Message(), io.BytesIO(b""))
        if "/repository/tree" in url:
            tree = [{"type": "blob", "path": p, "id": f"blob-{raw.hex()}"} for p, raw in files.items()]
            return _resp(tree, {"x-next-page": ""})
        if "/repository/files/" in url:
            path = next(p for p in files if urllib.parse.quote(p, safe="") in url)
            return _resp({"content": base64.b64encode(files[path]).decode(), "last_commit_id": "c1"})
        return _resp({"default_branch": "main", "web_url": f"https://gitlab.example.com/{project}"})


def gitlab_run(api, store, last_sync=LAST_SNAPSHOT):
    source = GitLabHttpSource(
        "https://gitlab.example.com", "tok", tuple(api.projects), (),
        retry=RetryPolicy(sleep=lambda s: None, jitter=lambda: 0.0),
    )
    with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", api.urlopen):
        return engine.run_sync(GitLabAdapter(source), store, Exact(), Kb(), last_sync=last_sync)


def stored_manifest(store):
    return manifest.deserialize_manifest(store.objects[manifest.MANIFEST_KEY].decode("utf-8"))


def both_synced():
    store = Store()
    gitlab_run(FakeGitLabApi({OK: {"a.md": b"# a v1"}, BROKEN: {"b.md": b"# b v1"}}), store)
    return store


class TestOneFailingProject(unittest.TestCase):
    def test_the_other_projects_sync_and_nothing_in_the_failing_one_is_tombstoned(self):
        store = both_synced()
        api = FakeGitLabApi({OK: {"a.md": b"# a v2"}, BROKEN: {}}, failing={BROKEN: 404})
        with self.assertLogs("common.engine", "ERROR") as logs:
            result = gitlab_run(api, store)
        self.assertEqual(store.objects[OK_KEY], b"# a v2\n")  # the healthy project syncs
        self.assertEqual(store.objects[BROKEN_KEY], b"# b v1\n")  # the failing one keeps its documents
        self.assertIn(BROKEN_KEY, stored_manifest(store).entries)  # and its stored state
        self.assertEqual((result.tombstoned, result.stale), (0, 1))
        self.assertTrue(result.export_complete)  # the run is still complete: the watermark advances
        line = next(m for m in logs.output if engine.STALE_LOG_EVENT in m)
        payload = json.loads(line.split(engine.STALE_LOG_EVENT, 1)[1])
        self.assertEqual(payload["source"], "gitlab")
        self.assertEqual(payload["scope"], BROKEN)  # the log line names the failing project
        self.assertEqual(payload["lastGoodSync"], LAST_SNAPSHOT)

    def test_an_api_error_is_retried_before_the_project_is_marked_stale(self):
        store = both_synced()
        api = FakeGitLabApi({OK: {"a.md": b"# a v1"}, BROKEN: {}}, failing={BROKEN: 503})
        result = gitlab_run(api, store)
        self.assertEqual(api.project_reads.count(BROKEN), 4)  # 4 attempts (D-61)
        self.assertEqual(result.stale, 1)

    def test_the_project_is_recorded_stale_with_its_last_good_sync(self):
        store = both_synced()
        gitlab_run(FakeGitLabApi({OK: {"a.md": b"# a v1"}, BROKEN: {}}, failing={BROKEN: 404}), store)
        record = stored_manifest(store).stale[BROKEN]
        self.assertEqual((record.scope, record.last_good_sync), (BROKEN, LAST_SNAPSHOT))
        self.assertIn("404", record.reason)

    def test_the_next_run_tries_it_again_and_keeps_the_first_last_good_sync(self):
        store = both_synced()
        gitlab_run(FakeGitLabApi({OK: {"a.md": b"# a v1"}, BROKEN: {}}, failing={BROKEN: 404}), store)
        api = FakeGitLabApi({OK: {"a.md": b"# a v1"}, BROKEN: {}}, failing={BROKEN: 404})
        result = gitlab_run(api, store, last_sync="2026-11-18T03:00:00Z")  # the watermark advanced
        self.assertIn(BROKEN, api.project_reads)  # tried again
        self.assertEqual(result.stale, 1)
        self.assertEqual(stored_manifest(store).stale[BROKEN].last_good_sync, LAST_SNAPSHOT)
        self.assertEqual(store.objects[BROKEN_KEY], b"# b v1\n")

    def test_a_repaired_project_syncs_and_leaves_the_stale_record(self):
        store = both_synced()
        gitlab_run(FakeGitLabApi({OK: {"a.md": b"# a v1"}, BROKEN: {}}, failing={BROKEN: 404}), store)
        result = gitlab_run(FakeGitLabApi({OK: {"a.md": b"# a v1"}, BROKEN: {"b.md": b"# b v2"}}), store)
        self.assertEqual(store.objects[BROKEN_KEY], b"# b v2\n")
        self.assertEqual(result.stale, 0)
        self.assertEqual(stored_manifest(store).stale, {})
        self.assertNotIn(b"stale", store.objects[manifest.MANIFEST_KEY])  # format unchanged when empty

    def test_a_quarantine_in_the_failing_project_is_kept(self):
        store = Store()
        gitlab_run(FakeGitLabApi({OK: {"a.md": b"# a"}, BROKEN: {"b.md": b"\xff"}}), store)
        self.assertIn(BROKEN_KEY, stored_manifest(store).quarantined)
        gitlab_run(FakeGitLabApi({OK: {"a.md": b"# a"}, BROKEN: {}}, failing={BROKEN: 404}), store)
        self.assertIn(BROKEN_KEY, stored_manifest(store).quarantined)

    def test_every_project_failing_still_fails_closed(self):
        store = both_synced()
        api = FakeGitLabApi({OK: {}, BROKEN: {}}, failing={OK: 404, BROKEN: 404})
        with self.assertRaises(SourceUnavailable):
            gitlab_run(api, store)
        self.assertEqual(store.objects[BROKEN_KEY], b"# b v1\n")


class TestOneFailingSpace(unittest.TestCase):
    """The same isolation for a Confluence space."""

    @staticmethod
    def _api(failing=()):
        """REST v2: the space id lookup, the space's page listing and one page read."""
        def urlopen(req, timeout=None):  # noqa: ARG001
            url = urllib.parse.urlparse(req.full_url)
            if url.path.endswith("/api/v2/spaces"):
                space = urllib.parse.parse_qs(url.query)["keys"][0]
            elif "/api/v2/spaces/" in url.path:
                space = url.path.split("/spaces/id-", 1)[1].split("/", 1)[0]
            else:
                page_id = url.path.rsplit("/", 1)[1]
                return _resp({"id": page_id, "title": "T", "version": {"number": 1},
                              "body": {"export_view": {"value": "<p>hi</p>"}}, "_links": {"webui": "/x"}})
            if space in failing:
                raise urllib.error.HTTPError(req.full_url, 403, "forbidden", email.message.Message(), io.BytesIO(b""))
            if url.path.endswith("/api/v2/spaces"):
                return _resp({"results": [{"id": f"id-{space}", "key": space}]})
            return _resp({"results": [{"id": f"{space}1", "title": "T", "version": {"number": 1}, "parentId": None}]})
        return urlopen

    def _run(self, store, failing=()):
        source = ConfluenceHttpSource(
            base_url="https://acme.atlassian.net", email="e", api_token="t", spaces=["OK", "GONE"],
            retry=RetryPolicy(sleep=lambda s: None, jitter=lambda: 0.0),
        )
        with mock.patch("confluence_export.confluence_client.urllib.request.urlopen", self._api(failing)):
            return engine.run_sync(ConfluenceAdapter(source), store, None, Kb(), last_sync=LAST_SNAPSHOT)

    def test_a_space_that_cannot_be_read_keeps_its_pages_and_is_stale(self):
        store = Store()
        self._run(store)
        gone_key = f"{confluence_content.PAGE_PREFIX}GONE/GONE1.html"
        self.assertIn(gone_key, store.objects)
        result = self._run(store, failing=("GONE",))
        self.assertEqual((result.tombstoned, result.stale), (0, 1))
        self.assertTrue(result.export_complete)
        self.assertIn(gone_key, store.objects)
        state = ConfluenceAdapter(None).decode_state(store.objects[confluence_content.MANIFEST_KEY])
        self.assertEqual(state.stale["GONE"].last_good_sync, LAST_SNAPSHOT)
        self.assertIn(gone_key, state.entries)


class TestPartialWatermark(unittest.TestCase):
    """The commit path: ``partial`` is set while a project is stale and cleared after repair."""

    def _commit(self, table, result, job):
        lease = DynamoSourceLease(table, lease_seconds=60)
        lease.acquire("gitlab", owner=job)
        return lease.commit("gitlab", job, engine.export_summary(result, "2026-11-18T03:00:00Z"), job)

    def test_partial_is_true_with_a_stale_project_and_cleared_after_repair(self):
        table = FakeControlTable()
        store = both_synced()
        failing = gitlab_run(FakeGitLabApi({OK: {"a.md": b"# a"}, BROKEN: {}}, failing={BROKEN: 404}), store)
        self.assertTrue(self._commit(table, failing, "JOB1")["partial"])
        self.assertTrue(table.items["source#gitlab"]["partial"])
        repaired = gitlab_run(FakeGitLabApi({OK: {"a.md": b"# a"}, BROKEN: {"b.md": b"# b"}}), store)
        self.assertFalse(self._commit(table, repaired, "JOB2")["partial"])
        self.assertFalse(table.items["source#gitlab"]["partial"])

    def test_the_last_snapshot_is_read_from_the_watermark(self):
        table = FakeControlTable()
        lease = DynamoSourceLease(table, lease_seconds=60)
        self.assertEqual(lease.last_snapshot("gitlab"), "")  # first run: never synced
        table.items["source#gitlab"] = {"pk": "source#gitlab", "snapshotCapturedAt": LAST_SNAPSHOT}
        self.assertEqual(lease.last_snapshot("gitlab"), LAST_SNAPSHOT)


if __name__ == "__main__":
    unittest.main()
