"""Text withdrawn at the source must not stay citable without a signal.

1. A Confluence label-only change (``deprecated`` added or removed without an edit) re-fetches the
   page, so its metadata file carries the new ``deprecated`` value (the retrieval filter).
2. A confirmed deletion at the source is marked removed even when the run is incomplete for that scope.
3. A held-back newer version marks the old stored object ``deprecated`` and drops its exact rows.
4. A marked removed key is not written again by a later run (a failed ingestion job heals on the next).
"""
from __future__ import annotations

import json
import unittest
from dataclasses import replace

from common import engine
from confluence_export.adapter import ConfluenceAdapter
from gitlab_export import content
from gitlab_export.adapter import GitLabAdapter
from gitlab_export.models import Diff, Identifier
from tests.support.runs import export_all
from tests.support.sources import (
    PROJECT, FakeConfluence, FakeGitLabProject, confluence_page as page, confluence_page_key as page_key,
)
from tests.support.stores import Exact, Store, save_state, stored_state


def key(path: str) -> str:
    return content.s3_key_for(PROJECT, path)


def deprecated_flag(store, object_key):
    attrs = json.loads(store.objects[object_key + engine.METADATA_SUFFIX])["metadataAttributes"]
    return attrs["deprecated"]["value"]["booleanValue"]


def confluence_sync(source, store):
    return export_all(ConfluenceAdapter(source), store, None)


class TestConfluenceLabelOnlyChange(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        self.source = FakeConfluence({"ENG": [page("1"), page("2")]})
        confluence_sync(self.source, self.store)
        self.source.reads.clear()

    def label(self, *ids):
        """Same version, parent and title; only the ``deprecated`` label changes."""
        self.source.pages["ENG"] = [replace(p, deprecated=p.page_id in ids) for p in self.source.pages["ENG"]]

    def test_a_deprecated_label_added_without_an_edit_refetches_the_page_and_flags_its_metadata_file(self):
        self.label("1")
        confluence_sync(self.source, self.store)
        self.assertEqual(self.source.reads, ["1"])
        self.assertTrue(deprecated_flag(self.store, page_key("ENG", "1")))
        self.assertFalse(deprecated_flag(self.store, page_key("ENG", "2")))

    def test_removing_the_label_refetches_the_page_again(self):
        self.label("1")
        confluence_sync(self.source, self.store)
        self.source.reads.clear()
        self.label()
        confluence_sync(self.source, self.store)
        self.assertEqual(self.source.reads, ["1"])
        self.assertFalse(deprecated_flag(self.store, page_key("ENG", "1")))

    def test_unchanged_labels_fetch_nothing_and_rewrite_nothing(self):
        self.label("1")
        confluence_sync(self.source, self.store)
        self.source.reads.clear()
        self.store.puts.clear()
        confluence_sync(self.source, self.store)
        self.assertEqual((self.source.reads, self.store.puts), ([], []))

    def test_the_labelled_page_ids_are_kept_in_the_space_cursor(self):
        self.label("2", "1")
        confluence_sync(self.source, self.store)
        stored = stored_state(self.store, ConfluenceAdapter(None))
        self.assertEqual(stored.cursors["confluence/ENG/"], {"spaceId": "id-ENG", "deprecated": "1,2"})


class TestConfirmedDeletionInAnIncompleteScope(unittest.TestCase):
    def test_a_gitlab_compare_deletion_is_marked_removed_while_another_file_of_the_project_is_unread(self):
        store, gitlab = Store(), FakeGitLabProject({"a.md": "# a", "b.md": "# b"})
        export_all(GitLabAdapter(gitlab), store, Exact())
        gitlab.push("s2", (Diff("a.md", "a.md"), Diff("b.md", "b.md", deleted_file=True)), {"a.md": "# a v2"})
        gitlab.unreadable = {"a.md"}
        result = export_all(GitLabAdapter(gitlab), store, Exact())
        self.assertFalse(result.export_complete)
        self.assertEqual(result.marked_removed, 1)
        self.assertNotIn(key("b.md"), store.objects)
        self.assertEqual(store.objects[key("a.md")], b"# a\n")  # unread: kept

    def test_a_page_gone_from_every_space_is_marked_removed_while_another_page_of_the_space_is_unread(self):
        store = Store()
        confluence_sync(FakeConfluence({"ENG": [page("1"), page("2")]}), store)
        unread = FakeConfluence({"ENG": [page("1", version=2)]})
        unread.unread = {"1"}
        result = confluence_sync(unread, store)
        self.assertEqual((result.export_complete, result.marked_removed), (False, 1))
        self.assertNotIn(page_key("ENG", "2"), store.objects)
        self.assertIn(page_key("ENG", "1"), store.objects)


class TestHeldBackNewerVersion(unittest.TestCase):
    def setUp(self):
        self.store, self.exact = Store(), Exact()
        self.gitlab = FakeGitLabProject({"a.md": "# a", "bad.md": "# old text"})
        self._run()

    def _run(self):
        return export_all(GitLabAdapter(self.gitlab), self.store, self.exact)

    def _push(self, sha, bad, compare=True):
        diffs = (Diff("bad.md", "bad.md"),) if compare else None
        self.gitlab.push(sha, diffs, {"a.md": "# a", "bad.md": bad})
        return self._run()

    def test_the_old_object_stays_but_its_metadata_file_says_deprecated(self):
        self.assertFalse(deprecated_flag(self.store, key("bad.md")))
        result = self._push("s2", b"\xff not utf-8")
        self.assertEqual(result.held_back, 1)
        self.assertEqual(self.store.objects[key("bad.md")], b"# old text\n")  # the object stays
        self.assertTrue(deprecated_flag(self.store, key("bad.md")))  # but retrieval filters it out
        self.assertFalse(deprecated_flag(self.store, key("a.md")))

    def test_a_held_back_record_rewrites_nothing(self):
        self._push("s2", b"\xff")
        self.store.puts.clear()
        self.gitlab.push("s3", (Diff("a.md", "a.md"),), {"a.md": "# a v2", "bad.md": b"\xff"})
        self._run()
        self.assertEqual([p for p in self.store.puts if p.startswith(key("bad.md"))], [])  # I1

    def test_a_readable_fix_writes_a_live_metadata_file_again(self):
        self._push("s2", b"\xff")
        self._push("s3", "# fixed")
        self.assertEqual(self.store.objects[key("bad.md")], b"# fixed\n")
        self.assertFalse(deprecated_flag(self.store, key("bad.md")))

    def test_a_tree_walk_refetches_a_file_reverted_to_its_stored_blob(self):
        # Stored blob B1, B2 held_back, then the file reverts to B1. The tree walk must fetch it
        # again, or its metadata file stays deprecated.
        self._push("s2", b"\xff", compare=False)
        self._push("s3", "# old text", compare=False)
        self.assertFalse(deprecated_flag(self.store, key("bad.md")))
        self.assertNotIn(key("bad.md"), stored_state(self.store, GitLabAdapter(None)).held_back)

    def test_the_old_versions_exact_rows_are_removed(self):
        ident = Identifier("jira-key", "OPS-1")
        prior = stored_state(self.store, GitLabAdapter(None))
        prior.entries[key("bad.md")] = replace(prior.entries[key("bad.md")], identifiers=(ident,))
        save_state(self.store, GitLabAdapter(self.gitlab), prior)
        self.exact.rows[(ident.key, key("bad.md"))] = "old evidence"
        self._push("s2", b"\xff")
        self.assertNotIn((ident.key, key("bad.md")), self.exact.rows)
        self.assertEqual(stored_state(self.store, GitLabAdapter(None)).entries[key("bad.md")].identifiers, ())


class TestARemovalMarkerStaysDeleted(unittest.TestCase):
    def test_a_key_marked_removed_is_not_written_again(self):
        store, gitlab = Store(), FakeGitLabProject({"a.md": "# a", "b.md": "# b"})
        export_all(GitLabAdapter(gitlab), store, Exact())
        gitlab.push("s2", (Diff("b.md", "b.md", deleted_file=True),), {"a.md": "# a"})
        export_all(GitLabAdapter(gitlab), store, Exact())  # the ingestion job of this run may end FAILED
        store.puts.clear()
        export_all(GitLabAdapter(gitlab), store, Exact())  # the next scheduled sync
        self.assertNotIn(key("b.md"), store.objects)
        self.assertNotIn(key("b.md") + engine.METADATA_SUFFIX, store.objects)
        self.assertEqual(store.puts, [])
        gitlab.push("s3", None, {"a.md": "# a"})  # even a full tree walk does not bring it back
        export_all(GitLabAdapter(gitlab), store, Exact())
        self.assertNotIn(key("b.md"), store.objects)
