"""F3 regression: an incomplete GitLab export must not let stale evidence look fresh.

A listed file whose content fetch fails is correctly PRESERVED (its key stays in ``seen_keys``,
so it is never tombstoned - Codex H1). The defect was that the export still reported success with
a fresh snapshot timestamp, so Bedrock could index the retained OLD object with zero document
failures and the Step Functions branch would advance the source watermark. Repeated failures kept
that old evidence apparently fresh past the stale-index threshold (D-75 freshness contract).

The contract asserted here: incompleteness is explicit and travels from the source adapter
(``SourceListing.incomplete_keys``) through the orchestrator (``SyncResult.export_complete``) into
the exporter's returned summary (``exportComplete``), which is what the state machine gates the
watermark write on. Preservation and ownership must be unaffected.
"""
from __future__ import annotations

import base64
import email.message
import json
import unittest
from unittest import mock

from gitlab_export import content, manifest
from gitlab_export.gitlab_client import GitLabHttpSource
from gitlab_export.handler import export_summary
from gitlab_export.models import SourceDoc
from gitlab_export.sync import run_sync
from tests.fakes import FakeExactIndex, FakeGitLab, FakeKbSync, FakeStore, read_listing


def _resp(body, headers=None):
    msg = email.message.Message()
    for k, v in (headers or {}).items():
        msg[k] = v

    class FakeResp:
        def read(self):
            return json.dumps(body).encode("utf-8")

        headers = msg

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    return FakeResp()


def _router(routes):
    def _urlopen(req, *a, **k):
        url = req.full_url if hasattr(req, "full_url") else str(req)
        if "/repository/branches/" in url:  # the default branch's HEAD (D-77)
            return _resp({"name": "main", "commit": {"id": "c1"}})
        return routes(url)

    return _urlopen


def doc(path="a.md", repo="r", body="hello", title="A"):
    return SourceDoc(path, repo, "c1", body, f"http://u/{path}", title, ())


class TestSourceReportsIncompleteness(unittest.TestCase):
    """The adapter already preserves the file; it must also SAY the export was incomplete."""

    def _source(self):
        return GitLabHttpSource(
            base_url="https://gitlab.example.com",
            token="t",
            allowed_projects=["team/repo"],
            allowed_path_prefixes=[],
        )

    def test_unreadable_file_is_reported_incomplete_and_still_preserved(self):
        def routes(url):
            if "/repository/tree" in url:
                return _resp(
                    [{"type": "blob", "path": "good.md"}, {"type": "blob", "path": "bad.md"}],
                    {"x-next-page": ""},
                )
            if "/repository/files/" in url:
                if "bad" in url:
                    return _resp({"last_commit_id": "c1"})  # no "content" → fetch fails
                return _resp({"last_commit_id": "c1", "content": base64.b64encode(b"# ok").decode()})
            return _resp({"default_branch": "main", "web_url": "https://gitlab.example.com/team/repo"})

        with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", _router(routes)):
            listing = read_listing(self._source())

        bad_key = content.s3_key_for("team/repo", "bad.md")
        self.assertIn(bad_key, listing.seen_keys)  # preserved: never tombstoned (H1)
        self.assertEqual(listing.incomplete_keys, frozenset({bad_key}))
        self.assertFalse(listing.complete)

    def test_a_fully_readable_export_is_complete(self):
        def routes(url):
            if "/repository/tree" in url:
                return _resp([{"type": "blob", "path": "good.md"}], {"x-next-page": ""})
            if "/repository/files/" in url:
                return _resp({"last_commit_id": "c1", "content": base64.b64encode(b"# ok").decode()})
            return _resp({"default_branch": "main", "web_url": "https://gitlab.example.com/team/repo"})

        with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", _router(routes)):
            listing = read_listing(self._source())

        self.assertEqual(listing.incomplete_keys, frozenset())
        self.assertTrue(listing.complete)


class TestSyncPropagatesIncompleteness(unittest.TestCase):
    def test_incomplete_listing_marks_the_result_incomplete_without_tombstoning(self):
        store, exact, kb = FakeStore(), FakeExactIndex(), FakeKbSync()
        # First run: both docs readable, both indexed.
        run_sync(FakeGitLab([doc("a.md"), doc("b.md")]), store, exact, kb)
        a_key, b_key = content.s3_key_for("r", "a.md"), content.s3_key_for("r", "b.md")
        self.assertIn(b_key, store.objects)

        # Second run: b.md is listed but unreadable. Its old object must survive untouched, and
        # the run must declare itself incomplete.
        store.delete_calls.clear()
        result = run_sync(
            FakeGitLab([doc("a.md")], extra_seen=(b_key,), incomplete=(b_key,)), store, exact, kb
        )

        self.assertFalse(result.export_complete)
        self.assertEqual(result.incomplete, 1)
        self.assertIn(b_key, store.objects)  # preserved
        self.assertEqual(store.delete_calls, [])  # not tombstoned
        self.assertEqual(result.tombstoned, 0)
        self.assertIn(a_key, store.objects)  # the readable doc is unaffected

    def test_a_complete_run_reports_complete(self):
        result = run_sync(FakeGitLab([doc("a.md")]), FakeStore(), FakeExactIndex(), FakeKbSync())
        self.assertTrue(result.export_complete)
        self.assertEqual(result.incomplete, 0)

    def test_repeated_failure_never_advances_beyond_incomplete(self):
        # The heart of F3: the same file failing night after night must keep reporting incomplete,
        # so the watermark gate never lets the retained old body look freshly verified.
        store, exact, kb = FakeStore(), FakeExactIndex(), FakeKbSync()
        run_sync(FakeGitLab([doc("a.md"), doc("b.md")]), store, exact, kb)
        b_key = content.s3_key_for("r", "b.md")

        for _ in range(3):
            result = run_sync(
                FakeGitLab([doc("a.md")], extra_seen=(b_key,), incomplete=(b_key,)), store, exact, kb
            )
            self.assertFalse(result.export_complete)
            self.assertIn(b_key, store.objects)
            self.assertIn(manifest.MANIFEST_KEY, store.objects)


class TestExporterSummaryContract(unittest.TestCase):
    """``exportComplete`` is the field the Step Functions branch gates the engine commit on."""

    def test_summary_reports_incompleteness_alongside_the_snapshot(self):
        store, exact, kb = FakeStore(), FakeExactIndex(), FakeKbSync()
        run_sync(FakeGitLab([doc("a.md"), doc("b.md")]), store, exact, kb)
        b_key = content.s3_key_for("r", "b.md")
        result = run_sync(
            FakeGitLab([doc("a.md")], extra_seen=(b_key,), incomplete=(b_key,)), store, exact, kb
        )

        summary = export_summary(result, "2026-09-23T03:00:00Z")
        self.assertIs(summary["exportComplete"], False)
        self.assertEqual(summary["incomplete"], 1)
        # The snapshot marker is still reported for diagnosis; the gate - not its absence - is what
        # withholds the watermark.
        self.assertEqual(summary["snapshotCapturedAt"], "2026-09-23T03:00:00Z")

    def test_complete_run_summary_is_gate_passing(self):
        result = run_sync(FakeGitLab([doc("a.md")]), FakeStore(), FakeExactIndex(), FakeKbSync())
        summary = export_summary(result, "2026-09-23T03:00:00Z")
        self.assertIs(summary["exportComplete"], True)
        self.assertEqual(summary["incomplete"], 0)


if __name__ == "__main__":
    unittest.main()
