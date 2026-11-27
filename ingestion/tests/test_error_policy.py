"""The ingestion error policy, driven through ``export_batch`` on the shared engine.

Transient errors (HTTP 5xx, 429, timeouts, connection resets) are retried by ``common.retry``; a
document that still fails is unread (its object stays, the run is incomplete, its stored version
is not advanced). Permanent errors (not UTF-8, over 1 MB, a metadata file over the KB cap)
quarantine the document: the sync state records its path, GitLab blob id or Confluence page
version, and reason, and it is fetched again only when that version changes. Nothing is ever
Tombstoned because it could not be read.
"""
from __future__ import annotations

import http.client
import json
import unittest

from common import engine
from common.engine import ScopeUnreadable
from confluence_export.adapter import ConfluenceAdapter
from gitlab_export import content
from gitlab_export.adapter import GitLabAdapter
from gitlab_export.models import ProjectHead
from tests.support.http_fakes import SleepRecorder, no_wait_retry
from tests.support.runs import export_all
from tests.support.sources import FakeConfluence, GitLabApi, confluence_page, gitlab_http_source, serving
from tests.support.stores import Exact, Store, stored_state

PROJECT = "team/repo"
GOOD, BAD = "good.md", "bad.md"
GOOD_KEY, BAD_KEY = content.s3_key_for(PROJECT, GOOD), content.s3_key_for(PROJECT, BAD)


def api(files, commit="c1"):
    """``files`` maps path -> (blob id, raw bytes); compare answers 404, so a moved HEAD walks the tree."""
    return GitLabApi({PROJECT: dict(files)}, sha=commit)


def gitlab_run(fake, store, sleep=None):
    source = gitlab_http_source(fake, retry=no_wait_retry(sleep, jitter=1.0))
    with serving(fake):
        return export_all(GitLabAdapter(source), store, Exact())


def state(store):
    return stored_state(store, GitLabAdapter(None))


def quarantine_line(logs) -> dict:
    line = next(m for m in logs.output if "RAG_INGEST_QUARANTINE" in m)
    return json.loads(line.split("RAG_INGEST_QUARANTINE", 1)[1])


class TestQuarantine(unittest.TestCase):
    def test_a_non_utf8_file_is_quarantined_and_nothing_else_is_affected(self):
        store = Store()
        gitlab_run(api({GOOD: ("g1", b"# good"), BAD: ("b1", b"# bad v1")}), store)
        with self.assertLogs("common.engine", "ERROR") as logs:
            result = gitlab_run(api({GOOD: ("g2", b"# good v2"), BAD: ("b2", b"\xff\xfe not utf-8")}, "c2"), store)
        self.assertEqual(store.objects[GOOD_KEY], b"# good v2\n")  # other documents sync
        self.assertEqual(store.objects[BAD_KEY], b"# bad v1\n")  # its existing object stays
        self.assertEqual((result.tombstoned, result.quarantined), (0, 1))
        self.assertTrue(result.export_complete)  # quarantined is handled, not unread
        record = state(store).quarantined[BAD_KEY]
        self.assertEqual((record.path, record.version, record.reason), (BAD, "b2", "not UTF-8"))
        self.assertEqual(quarantine_line(logs), {"source": "gitlab", "scope": PROJECT, "path": BAD, "reason": "not UTF-8"})

    def test_a_file_over_1_mb_is_quarantined(self):
        store = Store()
        result = gitlab_run(api({BAD: ("b1", b"x" * (engine.MAX_DOCUMENT_BYTES + 1))}), store)
        self.assertEqual(result.quarantined, 1)
        self.assertNotIn(BAD_KEY, store.objects)
        self.assertEqual(state(store).quarantined[BAD_KEY].reason, "over 1 MB")

    def test_an_unchanged_blob_is_not_fetched_again_even_after_a_force_push(self):
        store = Store()
        gitlab_run(api({GOOD: ("g1", b"# good"), BAD: ("b1", b"\xff")}), store)
        # Force-push: a new commit, the full tree walked again, every blob unchanged.
        fake = api({GOOD: ("g1", b"# good"), BAD: ("b1", b"\xff")}, "c9")
        result = gitlab_run(fake, store)
        self.assertEqual(fake.file_reads, [])
        self.assertEqual(result.quarantined, 1)
        self.assertIn(BAD_KEY, state(store).quarantined)

    def test_a_changed_blob_is_fetched_and_leaves_quarantine_once_readable(self):
        store = Store()
        gitlab_run(api({BAD: ("b1", b"\xff")}), store)
        fake = api({BAD: ("b2", b"# fixed")}, "c2")
        result = gitlab_run(fake, store)
        self.assertEqual(fake.file_reads, [BAD])
        self.assertEqual(store.objects[BAD_KEY], b"# fixed\n")
        self.assertEqual(result.quarantined, 0)
        self.assertEqual(state(store).quarantined, {})

    def test_a_quarantined_file_deleted_at_the_source_leaves_the_state(self):
        store = Store()
        gitlab_run(api({GOOD: ("g1", b"# good"), BAD: ("b1", b"\xff")}), store)
        gitlab_run(api({GOOD: ("g1", b"# good")}, "c2"), store)  # the deleting commit
        self.assertEqual(state(store).quarantined, {})

    def test_a_state_without_quarantines_has_no_quarantined_record(self):
        store = Store()
        gitlab_run(api({GOOD: ("g1", b"# good")}), store)
        self.assertNotIn(b"quarantined", store.objects[GitLabAdapter.state_key])


class TestMetadataOverCap(unittest.TestCase):
    """A metadata file over the KB metadata cap would fail the whole ingestion job, so the engine
    quarantines the document instead of writing it."""

    def test_a_long_front_matter_title_is_quarantined_not_written(self):
        store = Store()
        gitlab_run(api({GOOD: ("g1", b"# good"), BAD: ("b1", b"# bad v1")}), store)
        old_metadata = store.objects[engine.metadata_key(BAD_KEY)]
        long_title = b"---\ntitle: " + b"t" * 1100 + b"\n---\n# Long title\n"
        with self.assertLogs("common.engine", "ERROR") as logs:
            result = gitlab_run(api({GOOD: ("g2", b"# good v2"), BAD: ("b2", long_title)}, "c2"), store)
        self.assertEqual(store.objects[GOOD_KEY], b"# good v2\n")  # other documents sync
        self.assertEqual(store.objects[BAD_KEY], b"# bad v1\n")  # its stored body stays
        # The over-cap metadata file is never written; the old one only turns deprecated.
        self.assertEqual(store.objects[engine.metadata_key(BAD_KEY)],
                         old_metadata.replace(b'"booleanValue":false', b'"booleanValue":true'))
        self.assertEqual((result.quarantined, result.tombstoned), (1, 0))
        self.assertTrue(result.export_complete)
        record = state(store).quarantined[BAD_KEY]
        self.assertEqual((record.path, record.version, record.reason), (BAD, "b2", "metadata-over-cap"))
        self.assertEqual(quarantine_line(logs),
                         {"source": "gitlab", "scope": PROJECT, "path": BAD, "reason": "metadata-over-cap"})

    def test_a_new_document_over_the_cap_writes_nothing(self):
        store = Store()
        long_title = b"---\ntitle: " + b"t" * 1100 + b"\n---\nbody\n"
        result = gitlab_run(api({BAD: ("b1", long_title)}), store)
        self.assertEqual((result.quarantined, result.written), (1, 0))
        self.assertNotIn(BAD_KEY, store.objects)
        self.assertNotIn(engine.metadata_key(BAD_KEY), store.objects)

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
        fake = api({GOOD: ("g1", b"# good")})
        fake.failures[GOOD] = [(429, 7)]
        sleep, store = SleepRecorder(), Store()
        result = gitlab_run(fake, store, sleep)
        self.assertEqual(store.objects[GOOD_KEY], b"# good\n")
        self.assertTrue(result.export_complete)
        self.assertEqual(sleep.waits, [7.0])

    def test_a_file_that_exhausts_its_retries_keeps_its_object_and_does_not_advance(self):
        store = Store()
        gitlab_run(api({GOOD: ("g1", b"# good"), BAD: ("b1", b"# bad v1")}), store)
        fake = api({GOOD: ("g1", b"# good"), BAD: ("b2", b"# bad v2")}, "c2")
        fake.failures[BAD] = None  # 503 on every attempt
        result = gitlab_run(fake, store)
        self.assertEqual(fake.file_reads.count(BAD), 4)  # 4 attempts
        self.assertEqual(store.objects[BAD_KEY], b"# bad v1\n")  # old object stays
        self.assertFalse(result.export_complete)  # watermark withheld: the next run retries
        self.assertEqual((result.incomplete, result.tombstoned, result.quarantined), (1, 0, 0))
        self.assertEqual(state(store).entries[BAD_KEY].version, "b1")  # not advanced
        self.assertEqual(state(store).cursors[f"gitlab/{PROJECT}/"]["sha"], "c1")  # nor is the project SHA

    def test_a_broken_response_is_retried_then_left_unread(self):
        # http.client.IncompleteRead is an HTTPException, not an OSError.
        store = Store()
        gitlab_run(api({GOOD: ("g1", b"# good"), BAD: ("b1", b"# bad v1")}), store)
        fake = api({GOOD: ("g1", b"# good"), BAD: ("b2", b"# bad v2")}, "c2")
        answer = fake.urlopen

        def urlopen(req, timeout=None):
            if f"/repository/files/{BAD}" in req.full_url:
                fake.file_reads.append(BAD)
                raise http.client.IncompleteRead(b"# ba")
            return answer(req, timeout)

        fake.urlopen = urlopen
        result = gitlab_run(fake, store)
        self.assertEqual(fake.file_reads.count(BAD), 4)  # 4 attempts
        self.assertEqual(store.objects[BAD_KEY], b"# bad v1\n")  # old object stays
        self.assertEqual((result.export_complete, result.incomplete), (False, 1))

    def test_a_broken_tree_listing_makes_the_project_unreadable(self):
        fake = GitLabApi({PROJECT: {}}, failing={PROJECT: http.client.BadStatusLine("")})
        with serving(fake), self.assertRaises(ScopeUnreadable):
            gitlab_http_source(fake).list_tree(PROJECT, ProjectHead("main", "c1"))

    def test_the_run_budget_stops_retrying_further_documents(self):
        fake = api({"a.md": ("a", b"# a"), "b.md": ("b", b"# b"), "c.md": ("c", b"# c")})
        fake.failures["a.md"] = [(429, 60), (429, 60), (429, 60)]  # 180 s: the whole run budget
        fake.failures["b.md"] = [(503, None)]
        sleep = SleepRecorder()
        result = gitlab_run(fake, Store(), sleep)
        self.assertEqual(sum(sleep.waits), 180)
        self.assertEqual(fake.file_reads.count("b.md"), 1)  # budget spent: not retried
        self.assertEqual((result.written, result.incomplete), (2, 1))


class FetchCounter(ConfluenceAdapter):
    def __init__(self, source):
        super().__init__(source)
        self.fetched = 0

    def fetch(self, ref):
        self.fetched += 1
        return super().fetch(ref)


class TestConfluenceQuarantine(unittest.TestCase):
    """The same engine policy, keyed on the page version."""

    def test_a_page_over_1_mb_is_quarantined_until_its_version_changes(self):
        store, big = Store(), "<p>" + "x" * engine.MAX_DOCUMENT_BYTES + "</p>"
        first = export_all(FetchCounter(FakeConfluence({"ENG": [confluence_page("42", version=3, body=big)]})), store, None)
        self.assertEqual((first.quarantined, first.written), (1, 0))

        same = FetchCounter(FakeConfluence({"ENG": [confluence_page("42", version=3, body=big)]}))
        export_all(same, store, None)
        self.assertEqual(same.fetched, 0)  # unchanged version: not fetched again

        fixed = FetchCounter(FakeConfluence({"ENG": [confluence_page("42", version=4, body="<p>small</p>")]}))
        result = export_all(fixed, store, None)
        self.assertEqual((fixed.fetched, result.written, result.quarantined), (1, 1, 0))
