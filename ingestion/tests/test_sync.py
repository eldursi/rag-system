"""GitLab end to end through ``engine.export_scope`` (every scope, ``tests/support/runs.export_all``) against in-memory fakes (zero AWS, ADR-0013):
the objects, removal markers and exact-index rows a run writes, as observable writes rather than a plan."""
import unittest

from common.engine import StateCorruptError, metadata_key
from gitlab_export import content
from gitlab_export.adapter import GitLabAdapter
from gitlab_export.models import Identifier
from tests.support.runs import export_all
from tests.support.sources import FakeGitLab, gitlab_doc as doc
from tests.support.stores import Exact, Store, stored_state


def sync(docs, store=None, exact=None, source=None):
    store = store or Store()
    exact = exact or Exact()
    result = export_all(GitLabAdapter(source or FakeGitLab(docs)), store, exact)
    return result, store, exact


class TestExportBatch(unittest.TestCase):
    def test_first_run_writes_body_metadata_file_and_state(self):
        result, store, _exact = sync([doc("a.md")])
        key = content.s3_key_for("r", "a.md")
        self.assertIn(key, store.objects)
        self.assertIn(metadata_key(key), store.objects)
        self.assertIn("r", store.checkpoints.objects)
        self.assertEqual(result.written, 1)

    def test_renamed_doc_writes_new_evidence_and_marks_old_evidence_removed(self):
        # A rename is a new key plus a deletion. The old document must not linger.
        store, exact = Store(), Exact()
        ident = Identifier("route", "/checkout")
        sync([doc("old-name.md", ids=(ident,))], store=store, exact=exact)
        old_key = content.s3_key_for("r", "old-name.md")
        new_key = content.s3_key_for("r", "new-name.md")

        result, _store, exact = sync([doc("new-name.md", ids=(ident,))], store=store, exact=exact)

        self.assertEqual(result.marked_removed, 1)
        self.assertNotIn(old_key, store.objects)
        self.assertNotIn(metadata_key(old_key), store.objects)
        self.assertIn(new_key, store.objects)
        self.assertEqual(exact.rows[(ident.key, new_key)].path, "new-name.md")

    def test_exact_index_written_and_keys_match_lookup_scheme(self):
        ident = Identifier("service-repo", "payments")
        _r, _s, exact = sync([doc("a.md", ids=(ident,))])
        self.assertIn(("service-repo#payments", content.s3_key_for("r", "a.md")), exact.rows)

    def test_removal_marker_removes_exact_index_rows(self):
        store, exact = Store(), Exact()
        ident = Identifier("route", "/checkout")
        sync([doc("a.md", ids=(ident,))], store=store, exact=exact)
        self.assertIn((ident.key, content.s3_key_for("r", "a.md")), exact.rows)
        sync([], store=store, exact=exact)  # doc deleted
        self.assertNotIn((ident.key, content.s3_key_for("r", "a.md")), exact.rows)

    def test_deprecated_document_removes_its_exact_row(self):
        # A deprecation must close the exact-match path as well as semantic search.
        store, exact = Store(), Exact()
        ident = Identifier("route", "/checkout")
        sync([doc("a.md", body="current runbook", ids=(ident,))], store=store, exact=exact)
        _r, _store, exact = sync(
            [doc("a.md", body="---\nstatus: deprecated\n---\ncurrent runbook", ids=(ident,))],
            store=store,
            exact=exact,
        )
        self.assertNotIn((ident.key, content.s3_key_for("r", "a.md")), exact.rows)

    def test_corrupt_state_aborts_before_deleting_prior_evidence_or_exact_rows(self):
        # A source listing that no longer contains the document must not remove its S3 object
        # or exact row until an Owner restores or deletes the state.
        store, exact = Store(), Exact()
        ident = Identifier("route", "/checkout")
        sync([doc("gone.md", ids=(ident,))], store=store, exact=exact)
        gone_key = content.s3_key_for("r", "gone.md")
        store.checkpoints.objects["r"] = (b"{not json", "corrupt")
        store.puts.clear()
        store.deletes.clear()
        exact.puts.clear()
        exact.deletes.clear()

        with self.assertRaisesRegex(StateCorruptError, "checkpoint is corrupt"):
            sync([], store=store, exact=exact)

        self.assertIn(gone_key, store.objects)
        self.assertIn((ident.key, gone_key), exact.rows)
        self.assertEqual((store.puts, store.deletes, exact.puts, exact.deletes), ([], [], [], []))

    def test_identifier_change_updates_index(self):
        store, exact = Store(), Exact()
        sync([doc("a.md", ids=(Identifier("route", "/old"),))], store=store, exact=exact)
        sync([doc("a.md", ids=(Identifier("route", "/new"),))], store=store, exact=exact)
        self.assertNotIn(("route#/old", content.s3_key_for("r", "a.md")), exact.rows)
        self.assertIn(("route#/new", content.s3_key_for("r", "a.md")), exact.rows)

    def test_duplicate_identifier_indexes_both_documents(self):
        _r, _s, exact = sync(
            [doc("a.md", ids=(Identifier("route", "/x"),)), doc("b.md", ids=(Identifier("route", "/x"),))]
        )
        self.assertEqual(set(exact.rows), {("route#/x", content.s3_key_for("r", p)) for p in ("a.md", "b.md")})


class TestSharedIdentifier(unittest.TestCase):
    """Each document retains its own row when another document changes."""

    IDENT = Identifier("route", "/x")

    def setUp(self):
        # Both repositories have a document with route#/x.
        self.store, self.exact = Store(), Exact()
        self.keep = doc("keep.md", repo="r1")
        self.winner = doc("a.md", repo="r1", ids=(self.IDENT,))
        self.loser = doc("b.md", repo="r2", ids=(self.IDENT,))
        sync([self.keep, self.winner], self.store, self.exact)
        sync([self.keep, self.winner, self.loser], self.store, self.exact)
        self.assertEqual(set(self.exact.rows), {(self.IDENT.key, content.s3_key_for("r1", "a.md")),
                                                (self.IDENT.key, content.s3_key_for("r2", "b.md"))})

    def test_the_loser_gets_the_identifier_after_the_winner_is_deleted(self):
        sync([self.keep, self.loser], self.store, self.exact)  # a.md deleted; r2 unchanged
        sync([self.keep, self.loser], self.store, self.exact)  # nothing changed at the source
        self.assertEqual(self.exact.rows[(self.IDENT.key, content.s3_key_for("r2", "b.md"))].path, "b.md")
        self.assertNotIn((self.IDENT.key, content.s3_key_for("r1", "a.md")), self.exact.rows)

    def test_the_loser_gets_the_identifier_after_the_winner_drops_it(self):
        dropped = doc("a.md", repo="r1", body="no identifier now")
        sync([self.keep, dropped, self.loser], self.store, self.exact)
        sync([self.keep, dropped, self.loser], self.store, self.exact)
        self.assertEqual(self.exact.rows[(self.IDENT.key, content.s3_key_for("r2", "b.md"))].path, "b.md")
        self.assertNotIn((self.IDENT.key, content.s3_key_for("r1", "a.md")), self.exact.rows)

    def test_a_steady_conflict_fetches_nothing(self):
        # Both documents remain indexed without being fetched again.
        store, exact = Store(), Exact()
        docs = [doc("a.md", ids=(self.IDENT,)), doc("b.md", ids=(self.IDENT,))]
        sync(docs, store, exact)
        store.puts.clear()
        source = FakeGitLab(docs)
        sync(docs, store, exact, source)
        self.assertEqual((source.reads, store.puts), ([], []))
        self.assertEqual(len(exact.rows), 2)

    def test_both_identifiers_are_kept_in_sync_state(self):
        b = stored_state(self.store, GitLabAdapter(None)).entries[content.s3_key_for("r2", "b.md")]
        self.assertEqual(b.identifiers, (self.IDENT,))
