"""Export completeness (F3): an unread file keeps its object and withholds the last complete sync.

A listed file whose content fetch fails is PRESERVED (its key stays in ``seen_keys``, so it is
never marked removed). The run must also say it is incomplete: otherwise Bedrock indexes the retained
old object with zero document failures and the workflow advances the Last complete sync.

Incompleteness travels from the source client (an unread file) through ``engine.export_scope`` (every scope, ``tests/support/runs.export_all``)
(``SyncResult.export_complete``) into the batch result (``complete``), which the state machine
gates the last complete sync write on.
"""
from __future__ import annotations

import unittest

from gitlab_export import content
from gitlab_export.adapter import GitLabAdapter
from tests.support.runs import export_all
from tests.support.sources import FakeGitLab, GitLabApi, gitlab_doc as doc, gitlab_http_source, read_listing, serving
from tests.support.stores import Exact, Store

A_KEY, B_KEY = content.s3_key_for("r", "a.md"), content.s3_key_for("r", "b.md")


def listing(files):
    api = GitLabApi({"team/repo": files})
    with serving(api):
        return read_listing(gitlab_http_source(api))


class TestSourceReportsIncompleteness(unittest.TestCase):
    """The adapter already preserves the file; it must also SAY the export was incomplete."""

    def test_unreadable_file_is_reported_incomplete_and_still_preserved(self):
        got = listing({"good.md": b"# ok", "bad.md": {"last_commit_id": "c1"}})  # no "content": fetch fails
        bad_key = content.s3_key_for("team/repo", "bad.md")
        self.assertIn(bad_key, got.seen_keys)  # preserved: never marked removed
        self.assertEqual(got.incomplete_keys, frozenset({bad_key}))

    def test_a_fully_readable_export_is_complete(self):
        self.assertEqual(listing({"good.md": b"# ok"}).incomplete_keys, frozenset())


class TestSyncPropagatesIncompleteness(unittest.TestCase):
    def setUp(self):
        # First run: both docs readable, both indexed.
        self.store, self.exact = Store(), Exact()
        export_all(GitLabAdapter(FakeGitLab([doc("a.md"), doc("b.md")])), self.store, self.exact)
        self.store.deletes.clear()

    def run_with_b_unread(self):
        return export_all(GitLabAdapter(FakeGitLab([doc("a.md")], unread=(B_KEY,))), self.store, self.exact)

    def test_incomplete_listing_marks_the_result_incomplete_without_marking_anything_removed(self):
        result = self.run_with_b_unread()
        self.assertFalse(result.export_complete)
        self.assertEqual((result.incomplete, result.marked_removed), (1, 0))
        self.assertIn(B_KEY, self.store.objects)  # preserved
        self.assertEqual(self.store.deletes, [])  # not marked removed
        self.assertIn(A_KEY, self.store.objects)  # the readable doc is unaffected

    def test_repeated_failure_never_advances_beyond_incomplete(self):
        # The same file failing night after night must keep reporting incomplete, so the last complete sync
        # gate never lets the retained old body look freshly verified.
        for _ in range(3):
            result = self.run_with_b_unread()
            self.assertFalse(result.export_complete)
            self.assertIn(B_KEY, self.store.objects)
