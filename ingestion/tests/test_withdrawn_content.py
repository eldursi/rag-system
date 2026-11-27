"""Ticket 54 (D-101): text withdrawn at the source must not stay citable without a signal.

1. A Confluence label-only change (``deprecated`` added or removed without an edit) re-fetches the
   page, so its metadata file carries the new ``deprecated`` value (the retrieval filter, D-25).
2. A confirmed deletion at the source is Tombstoned even when the run is incomplete for that scope.
3. A quarantined newer version marks the old stored object ``deprecated`` and drops its exact rows.
4. A Tombstoned key is not written again by a later run (a failed ingestion job heals on the next).
"""
from __future__ import annotations

import json
import unittest
from dataclasses import replace

from common import engine
from confluence_export import content as confluence_content
from confluence_export.adapter import ConfluenceAdapter
from gitlab_export.adapter import GitLabAdapter
from gitlab_export.models import Identifier
from tests.test_change_only_sync import (
    FakeConfluence, FakeGitLab, confluence_sync, deleted, key, modified, page_key, summary, sync,
)
from tests.fakes import export_all
from tests.test_engine import Exact, Store

ENG = f"{confluence_content.PAGE_PREFIX}ENG/"


def deprecated_flag(store, object_key):
    attrs = json.loads(store.objects[object_key + engine.METADATA_SUFFIX])["metadataAttributes"]
    return attrs["deprecated"]["value"]["booleanValue"]


class LabelledConfluence(FakeConfluence):
    """The listing reports each page's ``deprecated`` label; a page read carries it too."""

    def __init__(self, pages):
        super().__init__(pages)
        self.labelled: set[str] = set()

    def list_space(self, space, space_id):
        return [replace(s, deprecated=s.page_id in self.labelled) for s in super().list_space(space, space_id)]

    def read_page(self, s):
        return replace(super().read_page(s), deprecated=s.page_id in self.labelled)


class TestConfluenceLabelOnlyChange(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        self.source = LabelledConfluence({"ENG": [summary("1"), summary("2")]})
        confluence_sync(self.source, self.store)
        self.source.reads.clear()

    def test_a_deprecated_label_added_without_an_edit_refetches_the_page_and_flags_its_metadata_file(self):
        self.source.labelled = {"1"}  # same version, parent and title
        confluence_sync(self.source, self.store)
        self.assertEqual(self.source.reads, ["1"])
        self.assertTrue(deprecated_flag(self.store, page_key("ENG", "1")))
        self.assertFalse(deprecated_flag(self.store, page_key("ENG", "2")))

    def test_removing_the_label_refetches_the_page_again(self):
        self.source.labelled = {"1"}
        confluence_sync(self.source, self.store)
        self.source.reads.clear()
        self.source.labelled = set()
        confluence_sync(self.source, self.store)
        self.assertEqual(self.source.reads, ["1"])
        self.assertFalse(deprecated_flag(self.store, page_key("ENG", "1")))

    def test_unchanged_labels_fetch_nothing_and_rewrite_nothing(self):
        self.source.labelled = {"1"}
        confluence_sync(self.source, self.store)
        self.source.reads.clear()
        self.store.puts.clear()
        confluence_sync(self.source, self.store)
        self.assertEqual((self.source.reads, self.store.puts), ([], []))

    def test_the_labelled_page_ids_are_kept_in_the_space_cursor(self):
        self.source.labelled = {"2", "1"}
        confluence_sync(self.source, self.store)
        stored = ConfluenceAdapter(None).decode_state(self.store.objects[confluence_content.MANIFEST_KEY])
        self.assertEqual(stored.cursors[ENG], {"spaceId": "id-ENG", "deprecated": "1,2"})


class TestConfirmedDeletionInAnIncompleteScope(unittest.TestCase):
    def test_a_gitlab_compare_deletion_is_tombstoned_while_another_file_of_the_project_is_unread(self):
        store, gitlab = Store(), FakeGitLab({"a.md": "# a", "b.md": "# b"})
        sync(gitlab, store)
        gitlab.push("s2", (modified("a.md"), deleted("b.md")), {"a.md": "# a v2"})
        gitlab.unreadable = {"a.md"}
        result = sync(gitlab, store)
        self.assertFalse(result.export_complete)
        self.assertEqual(result.tombstoned, 1)
        self.assertNotIn(key("b.md"), store.objects)
        self.assertEqual(store.objects[key("a.md")], b"# a\n")  # unread: kept

    def test_a_page_gone_from_every_space_is_tombstoned_while_another_page_of_the_space_is_unread(self):
        store = Store()
        source = FakeConfluence({"ENG": [summary("1"), summary("2")]})
        confluence_sync(source, store)

        class OneUnread(FakeConfluence):
            def read_page(self, s):
                return None

        unread = OneUnread({"ENG": [summary("1", version=2)]})
        result = confluence_sync(unread, store)
        self.assertEqual((result.export_complete, result.tombstoned), (False, 1))
        self.assertNotIn(page_key("ENG", "2"), store.objects)
        self.assertIn(page_key("ENG", "1"), store.objects)


class TestQuarantinedNewerVersion(unittest.TestCase):
    def setUp(self):
        self.store, self.exact = Store(), Exact()
        self.gitlab = FakeGitLab({"a.md": "# a", "bad.md": "# old text"})
        export_all(GitLabAdapter(self.gitlab), self.store, self.exact)

    def _run(self):
        return export_all(GitLabAdapter(self.gitlab), self.store, self.exact)

    def test_the_old_object_stays_but_its_metadata_file_says_deprecated(self):
        self.assertFalse(deprecated_flag(self.store, key("bad.md")))
        self.gitlab.push("s2", (modified("bad.md"),), {"a.md": "# a", "bad.md": b"\xff not utf-8"})
        result = self._run()
        self.assertEqual(result.quarantined, 1)
        self.assertEqual(self.store.objects[key("bad.md")], b"# old text\n")  # D-61: the object stays
        self.assertTrue(deprecated_flag(self.store, key("bad.md")))  # but retrieval filters it out
        self.assertFalse(deprecated_flag(self.store, key("a.md")))

    def test_a_held_quarantine_rewrites_nothing(self):
        self.gitlab.push("s2", (modified("bad.md"),), {"a.md": "# a", "bad.md": b"\xff"})
        self._run()
        self.store.puts.clear()
        self.gitlab.push("s3", (modified("a.md"),), {"a.md": "# a v2", "bad.md": b"\xff"})
        self._run()
        self.assertEqual([p for p in self.store.puts if p.startswith(key("bad.md"))], [])  # I1

    def test_a_readable_fix_writes_a_live_metadata_file_again(self):
        self.gitlab.push("s2", (modified("bad.md"),), {"a.md": "# a", "bad.md": b"\xff"})
        self._run()
        self.gitlab.push("s3", (modified("bad.md"),), {"a.md": "# a", "bad.md": "# fixed"})
        self._run()
        self.assertEqual(self.store.objects[key("bad.md")], b"# fixed\n")
        self.assertFalse(deprecated_flag(self.store, key("bad.md")))

    def test_a_tree_walk_refetches_a_file_reverted_to_its_stored_blob(self):
        # Audit #18: stored blob B1, B2 quarantined, then the file reverts to B1. The tree walk
        # must fetch it again, or its metadata file stays deprecated.
        self.gitlab.push("s2", None, {"a.md": "# a", "bad.md": b"\xff"})
        self._run()
        self.gitlab.push("s3", None, {"a.md": "# a", "bad.md": "# old text"})
        self._run()
        self.assertFalse(deprecated_flag(self.store, key("bad.md")))
        state = GitLabAdapter(None).decode_state(self.store.objects[GitLabAdapter.state_key])
        self.assertNotIn(key("bad.md"), state.quarantined)

    def test_the_old_versions_exact_rows_are_removed(self):
        ident = Identifier("jira-key", "OPS-1")
        prior = GitLabAdapter(None).decode_state(self.store.objects[GitLabAdapter.state_key])
        entry = prior.entries[key("bad.md")]
        prior.entries[key("bad.md")] = replace(entry, identifiers=(ident,))
        self.store.objects[GitLabAdapter.state_key] = GitLabAdapter(None).encode_state(prior)
        self.exact.rows[ident.key] = "old evidence"
        self.gitlab.push("s2", (modified("bad.md"),), {"a.md": "# a", "bad.md": b"\xff"})
        self._run()
        self.assertNotIn(ident.key, self.exact.rows)
        state = GitLabAdapter(None).decode_state(self.store.objects[GitLabAdapter.state_key])
        self.assertEqual(state.entries[key("bad.md")].identifiers, ())


class TestATombstoneStaysDeleted(unittest.TestCase):
    def test_a_tombstoned_key_is_not_written_again(self):
        store, gitlab = Store(), FakeGitLab({"a.md": "# a", "b.md": "# b"})
        sync(gitlab, store)
        gitlab.push("s2", (deleted("b.md"),), {"a.md": "# a"})
        sync(gitlab, store)  # the ingestion job of this run may end FAILED: vectors remain
        store.puts.clear()
        export_all(GitLabAdapter(gitlab), store, Exact())  # the next scheduled sync (twice a day, D-39)
        self.assertNotIn(key("b.md"), store.objects)
        self.assertNotIn(key("b.md") + engine.METADATA_SUFFIX, store.objects)
        self.assertEqual(store.puts, [])
        gitlab.push("s3", None, {"a.md": "# a"})  # even a full tree walk does not bring it back
        sync(gitlab, store)
        self.assertNotIn(key("b.md"), store.objects)


if __name__ == "__main__":
    unittest.main()
