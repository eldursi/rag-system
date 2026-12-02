"""Per-project isolation, driven through ``import_batch`` (``tests/support/runs.import_all``) on the shared engine.

A GitLab project or Confluence space that cannot be listed after retries keeps all its documents
(no removal markers), is recorded ``unreadable`` in the sync state with its last good sync, and writes one
``RAG_INGEST_PROJECT_STALE`` log line (alarmed through a metric filter). The other projects sync
and the run stays complete, so the Last complete sync advances with ``partial = true``. The next run
tries the project again; once it reads, the unreadable record goes and the next commit clears
``partial``. When every allowlisted project fails, the run still refuses the request.
"""
from __future__ import annotations

import json
import unittest
import urllib.parse
from unittest import mock

from common import engine
from common.lock import DynamoSourceLock
from confluence_import.adapter import ConfluenceAdapter
from confluence_import.confluence_client import ConfluenceHttpSource
from gitlab_import import content
from gitlab_import.adapter import GitLabAdapter
from tests.support.http_fakes import http_error, no_wait_retry, resp
from tests.support.runs import SourceUnavailable, import_all, index_request
from tests.support.sources import GitLabApi, gitlab_http_source, serving
from tests.support.stores import Store, checkpoint_bytes, stored_state
from tests.support.tables import FakeControlTable, acquire

OK, BROKEN = "team/ok", "team/broken"
OK_KEY = content.s3_key_for(OK, "a.md")
BROKEN_KEY = content.s3_key_for(BROKEN, "b.md")
LAST_SNAPSHOT = "2026-11-17T03:00:00Z"


def gitlab_run(ok_files, broken_files, store, failing=None, last_sync=LAST_SNAPSHOT):
    """1 run over 2 projects; ``failing`` is the HTTP status of every request to BROKEN."""
    api = GitLabApi({OK: ok_files, BROKEN: broken_files}, failing={BROKEN: failing} if failing else None)
    with serving(api):
        result = import_all(GitLabAdapter(gitlab_http_source(api)), store, last_sync=last_sync)
    return result, api


def state(store):
    return stored_state(store, GitLabAdapter(None))


def both_synced():
    store = Store()
    gitlab_run({"a.md": b"# a v1"}, {"b.md": b"# b v1"}, store)
    return store


class TestOneFailingProject(unittest.TestCase):
    def test_the_other_projects_sync_and_nothing_in_the_failing_one_is_marked_removed(self):
        store = both_synced()
        with self.assertLogs("common.engine", "ERROR") as logs:
            result, _ = gitlab_run({"a.md": b"# a v2"}, {}, store, failing=404)
        self.assertEqual(store.objects[OK_KEY], b"# a v2\n")  # the healthy project syncs
        self.assertEqual(store.objects[BROKEN_KEY], b"# b v1\n")  # the failing one keeps its documents
        self.assertIn(BROKEN_KEY, state(store).entries)  # and its stored state
        self.assertEqual((result.marked_removed, result.unreadable), (0, 1))
        self.assertTrue(result.import_complete)  # the run is still complete: the last complete sync advances
        line = next(m for m in logs.output if engine.LISTING_FAILED_LOG_EVENT in m)
        payload = json.loads(line.split(engine.LISTING_FAILED_LOG_EVENT, 1)[1])
        self.assertEqual((payload["source"], payload["projectOrSpace"], payload["lastGoodSync"]), ("gitlab", BROKEN, LAST_SNAPSHOT))

    def test_an_api_error_is_retried_before_the_project_is_marked_stale(self):
        store = both_synced()
        result, api = gitlab_run({"a.md": b"# a v1"}, {}, store, failing=503)
        self.assertEqual(api.project_reads.count(BROKEN), 4)  # 4 attempts
        self.assertEqual(result.unreadable, 1)

    def test_the_project_is_recorded_stale_with_its_last_good_sync(self):
        store = both_synced()
        gitlab_run({"a.md": b"# a v1"}, {}, store, failing=404)
        record = state(store).unreadable[BROKEN]
        self.assertEqual((record.project_or_space, record.last_good_sync), (BROKEN, LAST_SNAPSHOT))
        self.assertIn("404", record.reason)

    def test_the_next_run_tries_it_again_and_keeps_the_first_last_good_sync(self):
        store = both_synced()
        gitlab_run({"a.md": b"# a v1"}, {}, store, failing=404)
        result, api = gitlab_run({"a.md": b"# a v1"}, {}, store, failing=404, last_sync="2026-11-18T03:00:00Z")
        self.assertIn(BROKEN, api.project_reads)  # tried again
        self.assertEqual(result.unreadable, 1)
        self.assertEqual(state(store).unreadable[BROKEN].last_good_sync, LAST_SNAPSHOT)
        self.assertEqual(store.objects[BROKEN_KEY], b"# b v1\n")

    def test_a_repaired_project_syncs_and_leaves_the_stale_record(self):
        store = both_synced()
        gitlab_run({"a.md": b"# a v1"}, {}, store, failing=404)
        result, _ = gitlab_run({"a.md": b"# a v1"}, {"b.md": b"# b v2"}, store)
        self.assertEqual(store.objects[BROKEN_KEY], b"# b v2\n")
        self.assertEqual(result.unreadable, 0)
        self.assertEqual(state(store).unreadable, {})
        self.assertNotIn(b"unreadable", checkpoint_bytes(store))  # absent when empty

    def test_a_held_back_document_in_the_failing_project_is_kept(self):
        store = Store()
        gitlab_run({"a.md": b"# a"}, {"b.md": b"\xff"}, store)
        self.assertIn(BROKEN_KEY, state(store).excluded)
        gitlab_run({"a.md": b"# a"}, {}, store, failing=404)
        self.assertIn(BROKEN_KEY, state(store).excluded)

    def test_every_project_failing_still_fails_closed(self):
        store = both_synced()
        api = GitLabApi({OK: {}, BROKEN: {}}, failing={OK: 404, BROKEN: 404})
        with serving(api), self.assertRaises(SourceUnavailable):
            import_all(GitLabAdapter(gitlab_http_source(api)), store)
        self.assertEqual(store.objects[BROKEN_KEY], b"# b v1\n")


def confluence_api(failing=()):
    """REST v2: the space id lookup, the space's page listing (with its labels) and one page read.
    Every request for a space in ``failing`` answers 403."""
    def urlopen(req, timeout=None):  # noqa: ARG001
        url = urllib.parse.urlparse(req.full_url)
        if url.path.endswith("/api/v2/spaces"):
            space = urllib.parse.parse_qs(url.query)["keys"][0]
        elif "/api/v2/spaces/" in url.path:
            space = url.path.split("/spaces/id-", 1)[1].split("/", 1)[0]
        else:
            page_id = url.path.rsplit("/", 1)[1]
            return resp({"id": page_id, "title": "T", "version": {"number": 1},
                         "body": {"export_view": {"value": "<p>hi</p>"}}, "_links": {"webui": "/x"}})
        if space in failing:
            raise http_error(req.full_url, 403)
        if url.path.endswith("/api/v2/spaces"):
            return resp({"results": [{"id": f"id-{space}", "key": space}]})
        return resp({"results": [{"id": f"{space}1", "title": "T", "version": {"number": 1}, "parentId": None}]})
    return urlopen


class TestOneFailingSpace(unittest.TestCase):
    """The same isolation for a Confluence space."""

    def _run(self, store, failing=()):
        source = ConfluenceHttpSource(base_url="https://acme.atlassian.net", email="e", api_token="t",
                                      spaces=["OK", "GONE"], retry=no_wait_retry())
        with mock.patch("confluence_import.confluence_client.urllib.request.urlopen", confluence_api(failing)):
            return import_all(ConfluenceAdapter(source), store, last_sync=LAST_SNAPSHOT)

    def test_a_space_that_cannot_be_read_keeps_its_pages_and_is_stale(self):
        store = Store()
        self._run(store)
        gone_key = "confluence/GONE/GONE1.html"
        self.assertIn(gone_key, store.objects)
        result = self._run(store, failing=("GONE",))
        self.assertEqual((result.marked_removed, result.unreadable), (0, 1))
        self.assertTrue(result.import_complete)
        self.assertIn(gone_key, store.objects)
        stored = stored_state(store, ConfluenceAdapter(None))
        self.assertEqual(stored.unreadable["GONE"].last_good_sync, LAST_SNAPSHOT)
        self.assertIn(gone_key, stored.entries)


class TestPartialLastCompleteSync(unittest.TestCase):
    """The commit path: ``partial`` is set while a project is unreadable and cleared after repair."""

    def _commit(self, table, result, job):
        acquire(table, "gitlab", job)
        return DynamoSourceLock(table).commit("gitlab", job, index_request(result), job)

    def test_partial_is_true_with_a_stale_project_and_cleared_after_repair(self):
        table = FakeControlTable()
        store = both_synced()
        failing, _ = gitlab_run({"a.md": b"# a"}, {}, store, failing=404)
        self.assertTrue(self._commit(table, failing, "JOB1")["partial"])
        self.assertTrue(table.items["source#gitlab"]["partial"])
        repaired, _ = gitlab_run({"a.md": b"# a"}, {"b.md": b"# b"}, store)
        self.assertFalse(self._commit(table, repaired, "JOB2")["partial"])
        self.assertFalse(table.items["source#gitlab"]["partial"])

    def test_the_last_snapshot_is_read_from_the_last_complete_sync(self):
        table = FakeControlTable()
        lock = DynamoSourceLock(table)
        self.assertEqual(lock.last_snapshot("gitlab"), "")  # first run: never synced
        table.items["source#gitlab"] = {"pk": "source#gitlab", "snapshotCapturedAt": LAST_SNAPSHOT}
        self.assertEqual(lock.last_snapshot("gitlab"), LAST_SNAPSHOT)
