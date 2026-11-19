"""Export Completeness (D-27, F3): an unread file keeps its object and withholds the watermark.

A listed file whose content fetch fails is PRESERVED (its key stays in ``seen_keys``, so it is
never Tombstoned). The run must also say it is incomplete: otherwise Bedrock indexes the retained
old object with zero document failures and the workflow advances the Source Watermark.

The contract asserted here: incompleteness travels from the source client (an unread file) through
``engine.export_batch`` (``SyncResult.export_complete``) into the batch result (``complete``),
which the state machine gates the watermark write on. Preservation and ownership are unaffected.
"""
from __future__ import annotations

import base64
import email.message
import json
import unittest
from unittest import mock

from gitlab_export import content, manifest
from gitlab_export.gitlab_client import GitLabHttpSource
from gitlab_export.models import SourceDoc
from tests.fakes import FakeExactIndex, FakeGitLab, FakeStore, read_listing, sync_gitlab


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
        self.assertIn(bad_key, listing.seen_keys)  # preserved: never tombstoned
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
        store, exact = FakeStore(), FakeExactIndex()
        # First run: both docs readable, both indexed.
        sync_gitlab(FakeGitLab([doc("a.md"), doc("b.md")]), store, exact)
        a_key, b_key = content.s3_key_for("r", "a.md"), content.s3_key_for("r", "b.md")
        self.assertIn(b_key, store.objects)

        # Second run: b.md is listed but unreadable. Its old object must survive untouched, and
        # the run must declare itself incomplete.
        store.delete_calls.clear()
        result = sync_gitlab(
            FakeGitLab([doc("a.md")], extra_seen=(b_key,), incomplete=(b_key,)), store, exact
        )

        self.assertFalse(result.export_complete)
        self.assertEqual(result.incomplete, 1)
        self.assertIn(b_key, store.objects)  # preserved
        self.assertEqual(store.delete_calls, [])  # not tombstoned
        self.assertEqual(result.tombstoned, 0)
        self.assertIn(a_key, store.objects)  # the readable doc is unaffected

    def test_a_complete_run_reports_complete(self):
        result = sync_gitlab(FakeGitLab([doc("a.md")]), FakeStore(), FakeExactIndex())
        self.assertTrue(result.export_complete)
        self.assertEqual(result.incomplete, 0)

    def test_repeated_failure_never_advances_beyond_incomplete(self):
        # The heart of F3: the same file failing night after night must keep reporting incomplete,
        # so the watermark gate never lets the retained old body look freshly verified.
        store, exact = FakeStore(), FakeExactIndex()
        sync_gitlab(FakeGitLab([doc("a.md"), doc("b.md")]), store, exact)
        b_key = content.s3_key_for("r", "b.md")

        for _ in range(3):
            result = sync_gitlab(
                FakeGitLab([doc("a.md")], extra_seen=(b_key,), incomplete=(b_key,)), store, exact
            )
            self.assertFalse(result.export_complete)
            self.assertIn(b_key, store.objects)
            self.assertIn(manifest.MANIFEST_KEY, store.objects)


if __name__ == "__main__":
    unittest.main()
