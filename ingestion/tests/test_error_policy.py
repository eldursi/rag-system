"""Ticket 06 (D-61): the ingestion error policy, driven through ``export_batch`` on the shared engine.

Transient errors (HTTP 5xx, 429, timeouts, connection resets) are retried by ``common.retry``; a
document that still fails is unread (its object stays, the run is incomplete, its stored version
is not advanced). Permanent errors (not UTF-8, over 1 MB) quarantine the document: the sync state
records its path, GitLab blob id or Confluence page version, and reason, and it is fetched again
only when that version changes. Nothing is ever Tombstoned because it could not be read.
"""
from __future__ import annotations

import base64
import email.message
import http.client
import io
import json
import unittest
import urllib.error
import urllib.parse
from unittest import mock

from common import engine
from common.retry import RetryPolicy
from confluence_export.adapter import ConfluenceAdapter
from confluence_export.models import ConfluencePage, PageSummary
from gitlab_export import content, manifest
from gitlab_export.adapter import GitLabAdapter
from gitlab_export.gitlab_client import GitLabHttpSource
from gitlab_export.models import ProjectHead, ProjectUnreadable
from tests.fakes import export_all
from tests.test_engine import Exact, Store

PROJECT = "team/repo"
GOOD, BAD = "good.md", "bad.md"
GOOD_KEY, BAD_KEY = content.s3_key_for(PROJECT, GOOD), content.s3_key_for(PROJECT, BAD)


# --- A fake GitLab REST API behind urlopen --------------------------------------------------------
class FakeGitLabApi:
    """``files`` maps path -> (blob_id, raw bytes). ``failures`` maps path -> a list of HTTP
    statuses (with optional Retry-After) answered before the real content; ``None`` = always 503.
    ``commit`` is the branch HEAD; compare answers 404, so a moved HEAD walks the tree (D-77)."""

    def __init__(self, files, commit="c1"):
        self.files = dict(files)
        self.commit = commit
        self.failures: dict[str, list | None] = {}
        self.file_reads: list[str] = []

    def urlopen(self, req, timeout=None):  # noqa: ARG002
        url = req.full_url
        if "/repository/branches/" in url:
            return _resp({"name": "main", "commit": {"id": self.commit}})
        if "/repository/compare" in url:
            raise _http_error(url, 404)
        if "/repository/tree" in url:
            tree = [{"type": "blob", "path": p, "id": blob} for p, (blob, _raw) in self.files.items()]
            return _resp(tree, {"x-next-page": ""})
        if "/repository/files/" in url:
            path = next(p for p in self.files if urllib.parse.quote(p, safe="") in url)
            self.file_reads.append(path)
            if path in self.failures:
                queue = self.failures[path]
                if queue is None:
                    raise _http_error(url, 503)
                if queue:
                    status, retry_after = queue.pop(0)
                    raise _http_error(url, status, retry_after)
            blob, raw = self.files[path]
            return _resp({"content": base64.b64encode(raw).decode(), "blob_id": blob, "last_commit_id": self.commit})
        return _resp({"default_branch": "main", "web_url": f"https://gitlab.example.com/{PROJECT}"})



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


def _http_error(url, status, retry_after=None):
    headers = email.message.Message()
    if retry_after is not None:
        headers["Retry-After"] = str(retry_after)
    return urllib.error.HTTPError(url, status, "error", headers, io.BytesIO(b""))


class SleepRecorder:
    def __init__(self):
        self.waits: list[float] = []

    def __call__(self, seconds):
        self.waits.append(seconds)


def gitlab_run(api, store, sleep=None):
    source = GitLabHttpSource(
        "https://gitlab.example.com", "tok", (PROJECT,), (),
        retry=RetryPolicy(sleep=sleep or SleepRecorder(), jitter=lambda: 1.0),
    )
    with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", api.urlopen):
        return export_all(GitLabAdapter(source), store, Exact())


def stored_manifest(store):
    return manifest.deserialize_manifest(store.objects[manifest.MANIFEST_KEY].decode("utf-8"))


class TestQuarantine(unittest.TestCase):
    def test_a_non_utf8_file_is_quarantined_and_nothing_else_is_affected(self):
        store = Store()
        gitlab_run(FakeGitLabApi({GOOD: ("g1", b"# good"), BAD: ("b1", b"# bad v1")}), store)
        api = FakeGitLabApi({GOOD: ("g2", b"# good v2"), BAD: ("b2", b"\xff\xfe not utf-8")}, commit="c2")
        with self.assertLogs("common.engine", "ERROR") as logs:
            result = gitlab_run(api, store)
        self.assertEqual(store.objects[GOOD_KEY], b"# good v2\n")  # other documents sync
        self.assertEqual(store.objects[BAD_KEY], b"# bad v1\n")  # its existing object stays
        self.assertEqual((result.tombstoned, result.quarantined), (0, 1))
        self.assertTrue(result.export_complete)  # quarantined is handled, not unread
        record = stored_manifest(store).quarantined[BAD_KEY]
        self.assertEqual((record.path, record.version, record.reason), (BAD, "b2", "not UTF-8"))
        line = next(m for m in logs.output if "RAG_INGEST_QUARANTINE" in m)
        payload = json.loads(line.split("RAG_INGEST_QUARANTINE", 1)[1])
        self.assertEqual(payload, {"source": "gitlab", "scope": PROJECT, "path": BAD, "reason": "not UTF-8"})

    def test_a_file_over_1_mb_is_quarantined(self):
        store = Store()
        result = gitlab_run(FakeGitLabApi({BAD: ("b1", b"x" * (engine.MAX_DOCUMENT_BYTES + 1))}), store)
        self.assertEqual(result.quarantined, 1)
        self.assertNotIn(BAD_KEY, store.objects)
        self.assertEqual(stored_manifest(store).quarantined[BAD_KEY].reason, "over 1 MB")

    def test_an_unchanged_blob_is_not_fetched_again_even_after_a_force_push(self):
        store = Store()
        gitlab_run(FakeGitLabApi({GOOD: ("g1", b"# good"), BAD: ("b1", b"\xff")}), store)
        # Force-push: a new commit for every file, the full tree walked again, the bad blob unchanged.
        # Since D-77 the walk also skips the good file: its blob id is unchanged.
        api = FakeGitLabApi({GOOD: ("g1", b"# good"), BAD: ("b1", b"\xff")}, commit="c9")
        result = gitlab_run(api, store)
        self.assertEqual(api.file_reads, [])
        self.assertEqual(result.quarantined, 1)
        self.assertIn(BAD_KEY, stored_manifest(store).quarantined)

    def test_a_changed_blob_is_fetched_and_leaves_quarantine_once_readable(self):
        store = Store()
        gitlab_run(FakeGitLabApi({BAD: ("b1", b"\xff")}), store)
        api = FakeGitLabApi({BAD: ("b2", b"# fixed")}, commit="c2")
        result = gitlab_run(api, store)
        self.assertEqual(api.file_reads, [BAD])
        self.assertEqual(store.objects[BAD_KEY], b"# fixed\n")
        self.assertEqual(result.quarantined, 0)
        self.assertEqual(stored_manifest(store).quarantined, {})

    def test_a_quarantined_file_deleted_at_the_source_leaves_the_state(self):
        store = Store()
        gitlab_run(FakeGitLabApi({GOOD: ("g1", b"# good"), BAD: ("b1", b"\xff")}), store)
        gitlab_run(FakeGitLabApi({GOOD: ("g1", b"# good")}, commit="c2"), store)  # the deleting commit
        self.assertEqual(stored_manifest(store).quarantined, {})

    def test_the_sync_state_round_trips_without_quarantines_byte_for_byte(self):
        store = Store()
        gitlab_run(FakeGitLabApi({GOOD: ("g1", b"# good")}), store)
        self.assertNotIn(b"quarantined", store.objects[manifest.MANIFEST_KEY])


class TestMetadataOverCap(unittest.TestCase):
    """D5.1: a metadata file over the KB metadata cap (D-25, D-44) would fail the whole ingestion job,
    so the engine quarantines the document instead of writing it (D-61 amendment)."""

    def test_a_long_front_matter_title_is_quarantined_not_written(self):
        store = Store()
        gitlab_run(FakeGitLabApi({GOOD: ("g1", b"# good"), BAD: ("b1", b"# bad v1")}), store)
        old_metadata = store.objects[engine.metadata_key(BAD_KEY)]
        long_title = b"---\ntitle: " + b"t" * 1100 + b"\n---\n# Long title\n"
        api = FakeGitLabApi({GOOD: ("g2", b"# good v2"), BAD: ("b2", long_title)}, commit="c2")
        with self.assertLogs("common.engine", "ERROR") as logs:
            result = gitlab_run(api, store)
        self.assertEqual(store.objects[GOOD_KEY], b"# good v2\n")  # other documents sync
        self.assertEqual(store.objects[BAD_KEY], b"# bad v1\n")  # its stored body stays
        # The over-cap metadata file is never written; the old one only turns deprecated (D-101).
        self.assertEqual(store.objects[engine.metadata_key(BAD_KEY)],
                         old_metadata.replace(b'"booleanValue":false', b'"booleanValue":true'))
        self.assertEqual((result.quarantined, result.tombstoned), (1, 0))
        self.assertTrue(result.export_complete)
        record = stored_manifest(store).quarantined[BAD_KEY]
        self.assertEqual((record.path, record.version, record.reason), (BAD, "b2", "metadata-over-cap"))
        line = next(m for m in logs.output if "RAG_INGEST_QUARANTINE" in m)
        payload = json.loads(line.split("RAG_INGEST_QUARANTINE", 1)[1])
        self.assertEqual(payload, {"source": "gitlab", "scope": PROJECT, "path": BAD, "reason": "metadata-over-cap"})

    def test_a_new_document_over_the_cap_writes_nothing(self):
        store = Store()
        long_title = b"---\ntitle: " + b"t" * 1100 + b"\n---\nbody\n"
        result = gitlab_run(FakeGitLabApi({BAD: ("b1", long_title)}), store)
        self.assertEqual((result.quarantined, result.written), (1, 0))
        self.assertNotIn(BAD_KEY, store.objects)
        self.assertNotIn(engine.metadata_key(BAD_KEY), store.objects)

    def test_a_normal_title_passes(self):
        store = Store()
        title = b"Token Audience Mismatch (AUTH-4031): Diagnosis, Mitigation and Escalation Runbook"
        result = gitlab_run(FakeGitLabApi({GOOD: ("g1", b"---\ntitle: " + title + b"\n---\nbody\n")}), store)
        self.assertEqual((result.quarantined, result.written), (0, 1))
        self.assertIn(engine.metadata_key(GOOD_KEY), store.objects)

    def test_the_budget_keeps_a_margin_under_the_kb_cap(self):
        self.assertLess(engine.METADATA_MAX_BYTES, engine.KB_METADATA_CAP_BYTES)
        self.assertLess(engine.METADATA_MAX_KEYS, engine.KB_METADATA_CAP_KEYS)

    def test_too_many_keys_is_over_the_cap(self):
        attrs = {f"k{i}": {"value": {"type": "BOOLEAN", "booleanValue": True}} for i in range(engine.METADATA_MAX_KEYS + 1)}
        doc = engine.Document(key="k.md", body="b", metadata_json=json.dumps({"metadataAttributes": attrs}), scope="s", path="p")
        with self.assertRaises(engine.PermanentDocumentError) as caught:
            engine.check_metadata_cap(doc)
        self.assertEqual(caught.exception.reason, "metadata-over-cap")


class TestTransientRetries(unittest.TestCase):
    def test_429_then_200_succeeds_after_honouring_retry_after(self):
        api = FakeGitLabApi({GOOD: ("g1", b"# good")})
        api.failures[GOOD] = [(429, 7)]
        sleep = SleepRecorder()
        store = Store()
        result = gitlab_run(api, store, sleep)
        self.assertEqual(store.objects[GOOD_KEY], b"# good\n")
        self.assertTrue(result.export_complete)
        self.assertEqual(sleep.waits, [7.0])

    def test_a_file_that_exhausts_its_retries_keeps_its_object_and_does_not_advance(self):
        store = Store()
        gitlab_run(FakeGitLabApi({GOOD: ("g1", b"# good"), BAD: ("b1", b"# bad v1")}), store)
        api = FakeGitLabApi({GOOD: ("g1", b"# good"), BAD: ("b2", b"# bad v2")}, commit="c2")
        api.failures[BAD] = None  # 503 on every attempt
        sleep = SleepRecorder()
        result = gitlab_run(api, store, sleep)
        self.assertEqual(api.file_reads.count(BAD), 4)  # 4 attempts
        self.assertEqual(store.objects[BAD_KEY], b"# bad v1\n")  # old object stays
        self.assertFalse(result.export_complete)  # watermark withheld: the next run retries
        self.assertEqual((result.incomplete, result.tombstoned, result.quarantined), (1, 0, 0))
        self.assertEqual(stored_manifest(store).entries[BAD_KEY].blob_id, "b1")  # not advanced
        self.assertEqual(stored_manifest(store).projects[PROJECT]["sha"], "c1")  # nor is the project SHA

    def test_a_broken_response_is_retried_then_left_unread(self):
        # http.client.IncompleteRead is an HTTPException, not an OSError (audit #2).
        store = Store()
        gitlab_run(FakeGitLabApi({GOOD: ("g1", b"# good"), BAD: ("b1", b"# bad v1")}), store)
        api = FakeGitLabApi({GOOD: ("g1", b"# good"), BAD: ("b2", b"# bad v2")}, commit="c2")
        answer = api.urlopen

        def urlopen(req, timeout=None):
            if f"/repository/files/{BAD}" in req.full_url:
                api.file_reads.append(BAD)
                raise http.client.IncompleteRead(b"# ba")
            return answer(req, timeout)

        api.urlopen = urlopen
        result = gitlab_run(api, store)
        self.assertEqual(api.file_reads.count(BAD), 4)  # 4 attempts
        self.assertEqual(store.objects[BAD_KEY], b"# bad v1\n")  # old object stays
        self.assertEqual((result.export_complete, result.incomplete), (False, 1))

    def test_a_broken_tree_listing_makes_the_project_unreadable(self):
        def urlopen(req, timeout=None):  # noqa: ARG001
            raise http.client.BadStatusLine("")

        source = GitLabHttpSource("https://gitlab.example.com", "tok", (PROJECT,), (),
                                  retry=RetryPolicy(sleep=SleepRecorder(), jitter=lambda: 1.0))
        with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", urlopen):
            with self.assertRaises(ProjectUnreadable):
                source.list_tree(PROJECT, ProjectHead("main", "c1"))

    def test_the_run_budget_stops_retrying_further_documents(self):
        api = FakeGitLabApi({"a.md": ("a", b"# a"), "b.md": ("b", b"# b"), "c.md": ("c", b"# c")})
        api.failures["a.md"] = [(429, 60), (429, 60), (429, 60)]  # 180 s: the whole run budget
        api.failures["b.md"] = [(503, None)]
        sleep = SleepRecorder()
        result = gitlab_run(api, Store(), sleep)
        self.assertEqual(sum(sleep.waits), 180)
        self.assertEqual(api.file_reads.count("b.md"), 1)  # budget spent: not retried
        self.assertEqual((result.written, result.incomplete), (2, 1))


class TestRetryPolicy(unittest.TestCase):
    def _fail(self, *errors):
        queue = list(errors)

        def request():
            if queue:
                raise queue.pop(0)
            return "ok"

        return request

    def test_full_jitter_backoff_from_1s_capped_at_20s(self):
        sleep = SleepRecorder()
        policy = RetryPolicy(sleep=sleep, jitter=lambda: 1.0)
        errors = [_http_error("u", 500) for _ in range(3)]
        self.assertEqual(policy.call(self._fail(*errors)), "ok")
        self.assertEqual(sleep.waits, [1.0, 2.0, 4.0])
        jittered = SleepRecorder()
        RetryPolicy(sleep=jittered, jitter=lambda: 0.5).call(self._fail(_http_error("u", 502)))
        self.assertEqual(jittered.waits, [0.5])

    def test_wait_is_capped_at_20s_and_retry_after_at_60s(self):
        policy = RetryPolicy(sleep=SleepRecorder(), jitter=lambda: 1.0)
        self.assertEqual(policy.wait_for(6, _http_error("u", 500)), 20.0)
        self.assertEqual(policy.wait_for(1, _http_error("u", 429, 300)), 60.0)

    def test_timeouts_and_connection_resets_are_transient(self):
        sleep = SleepRecorder()
        policy = RetryPolicy(sleep=sleep, jitter=lambda: 1.0)
        errors = (TimeoutError(), urllib.error.URLError(ConnectionResetError()), ConnectionResetError())
        self.assertEqual(policy.call(self._fail(*errors)), "ok")
        self.assertEqual(len(sleep.waits), 3)

    def test_broken_http_responses_are_transient(self):
        sleep = SleepRecorder()
        policy = RetryPolicy(sleep=sleep, jitter=lambda: 1.0)
        errors = (http.client.IncompleteRead(b"x"), http.client.BadStatusLine(""))
        self.assertEqual(policy.call(self._fail(*errors)), "ok")
        self.assertEqual(len(sleep.waits), 2)

    def test_permanent_http_errors_are_not_retried(self):
        sleep = SleepRecorder()
        with self.assertRaises(urllib.error.HTTPError):
            RetryPolicy(sleep=sleep).call(self._fail(_http_error("u", 404)))
        self.assertEqual(sleep.waits, [])

    def test_four_attempts_at_most(self):
        policy = RetryPolicy(sleep=SleepRecorder(), jitter=lambda: 0.0)
        with self.assertRaises(urllib.error.HTTPError):
            policy.call(self._fail(*[_http_error("u", 503) for _ in range(4)]))


# --- Confluence: the same engine policy keyed on the page version ----------------------------------
class Pages:
    spaces = ("ENG",)

    def __init__(self, pages):
        self.pages = pages

    def space_id(self, space):
        return "1"

    def list_space(self, space, space_id):
        return [PageSummary(p.space, p.page_id, p.version, p.parent_id, p.title) for p in self.pages]

    def read_page(self, summary):
        return next(p for p in self.pages if p.page_id == summary.page_id)


def page(version, body):
    return ConfluencePage(space="ENG", page_id="42", title="Big", version=version,
                          url="https://c/wiki/42", body_html=body)


class FetchCounter(ConfluenceAdapter):
    def __init__(self, source):
        super().__init__(source)
        self.fetched = 0

    def fetch(self, ref):
        self.fetched += 1
        return super().fetch(ref)


class TestConfluenceQuarantine(unittest.TestCase):
    def test_a_page_over_1_mb_is_quarantined_until_its_version_changes(self):
        store, big = Store(), "<p>" + "x" * engine.MAX_DOCUMENT_BYTES + "</p>"
        first = export_all(FetchCounter(Pages([page(3, big)])), store, None)
        self.assertEqual((first.quarantined, first.written), (1, 0))

        same = FetchCounter(Pages([page(3, big)]))
        export_all(same, store, None)
        self.assertEqual(same.fetched, 0)  # unchanged version: not fetched again

        fixed = FetchCounter(Pages([page(4, "<p>small</p>")]))
        result = export_all(fixed, store, None)
        self.assertEqual((fixed.fetched, result.written, result.quarantined), (1, 1, 0))
