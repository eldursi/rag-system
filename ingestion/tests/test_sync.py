"""GitLab end to end through ``engine.export_batch`` against in-memory fakes (zero AWS, ADR-0013).
Pins AGENTS.md rule 7 (SHA gate I1 and Tombstones, D-50), as observable writes rather than a plan."""
import unittest

from common.engine import StateCorruptError, metadata_key
from gitlab_export import content, manifest
from gitlab_export.models import Identifier, SourceDoc
from tests.fakes import FakeExactIndex, FakeGitLab, FakeStore, sync_gitlab


def doc(path="a.md", repo="r", body="hello", title="A", ids=()):
    return SourceDoc(path, repo, "c1", body, f"http://u/{path}", title, ids)


def sync(docs, store=None, exact=None):
    store = store or FakeStore()
    exact = exact or FakeExactIndex()
    result = sync_gitlab(FakeGitLab(docs), store, exact)
    return result, store, exact


class TestExportBatch(unittest.TestCase):
    def test_first_run_writes_md_metadata_file_and_manifest(self):
        result, store, _exact = sync([doc("a.md")])
        key = content.s3_key_for("r", "a.md")
        self.assertIn(key, store.objects)
        self.assertIn(metadata_key(key), store.objects)
        self.assertIn(manifest.MANIFEST_KEY, store.objects)
        self.assertEqual(result.written, 1)

    def test_second_identical_run_writes_nothing(self):
        # I1 governs our WRITES: no .md / metadata file / manifest rewrite.
        store = FakeStore()
        sync([doc("a.md", body="hello")], store=store)
        store.put_calls.clear()
        result, _s, _e = sync([doc("a.md", body="hello")], store=store)
        self.assertEqual(store.put_calls, [])  # nothing rewritten, not even the manifest (I1)
        self.assertEqual(result.written, 0)  # not even fetched: the HEAD SHA is unchanged (D-77)

    def test_changed_doc_rewrites(self):
        store = FakeStore()
        sync([doc("a.md", body="v1")], store=store)
        result, _s, _e = sync([doc("a.md", body="v2")], store=store)
        self.assertEqual(result.written, 1)

    def test_deleted_doc_is_tombstoned_and_objects_removed(self):
        store = FakeStore()
        sync([doc("a.md"), doc("gone.md")], store=store)
        gone_key = content.s3_key_for("r", "gone.md")
        result, _s, _e = sync([doc("a.md")], store=store)
        self.assertEqual(result.tombstoned, 1)
        self.assertNotIn(gone_key, store.objects)
        self.assertNotIn(metadata_key(gone_key), store.objects)

    def test_renamed_doc_writes_new_evidence_and_tombstones_old_evidence(self):
        # P3-text: a rename is a new key plus a deletion. The old evidence must not linger.
        store, exact = FakeStore(), FakeExactIndex()
        ident = Identifier("route", "/checkout")
        sync([doc("old-name.md", ids=(ident,))], store=store, exact=exact)
        old_key = content.s3_key_for("r", "old-name.md")
        new_key = content.s3_key_for("r", "new-name.md")

        result, _store, exact = sync(
            [doc("new-name.md", ids=(ident,))], store=store, exact=exact
        )

        self.assertEqual(result.tombstoned, 1)
        self.assertNotIn(old_key, store.objects)
        self.assertNotIn(metadata_key(old_key), store.objects)
        self.assertIn(new_key, store.objects)
        self.assertEqual(exact.rows[ident.key].path, "new-name.md")

    def test_exact_index_written_and_keys_match_lookup_scheme(self):
        ident = Identifier("service-repo", "payments")
        _r, _s, exact = sync([doc("a.md", ids=(ident,))])
        self.assertIn("service-repo#payments", exact.rows)  # matches DynamoExactLookup composite key

    def test_tombstone_removes_exact_index_rows(self):
        store, exact = FakeStore(), FakeExactIndex()
        ident = Identifier("route", "/checkout")
        sync([doc("a.md", ids=(ident,))], store=store, exact=exact)
        self.assertIn(ident.key, exact.rows)
        sync([], store=store, exact=exact)  # doc deleted
        self.assertNotIn(ident.key, exact.rows)

    def test_deprecated_document_removes_its_exact_row(self):
        # P4: a deprecation transition must close the Exact Match path as well as semantic search.
        store, exact = FakeStore(), FakeExactIndex()
        ident = Identifier("route", "/checkout")
        sync([doc("a.md", body="current runbook", ids=(ident,))], store=store, exact=exact)
        _r, _store, exact = sync(
            [doc("a.md", body="---\nstatus: deprecated\n---\ncurrent runbook", ids=(ident,))],
            store=store,
            exact=exact,
        )
        self.assertNotIn(ident.key, exact.rows)

    def test_corrupt_manifest_aborts_before_deleting_prior_evidence_or_exact_rows(self):
        # Fail closed (D-50): never infer deletion ownership from corrupt state. A source listing that
        # no longer contains the document must not remove its S3 evidence or exact row until an
        # operator restores/reconciles a trustworthy manifest.
        store, exact = FakeStore(), FakeExactIndex()
        ident = Identifier("route", "/checkout")
        sync([doc("gone.md", ids=(ident,))], store=store, exact=exact)
        gone_key = content.s3_key_for("r", "gone.md")
        store.objects[manifest.MANIFEST_KEY] = "{not json"
        store.put_calls.clear()
        store.delete_calls.clear()
        exact.put_calls.clear()
        exact.delete_calls.clear()

        with self.assertRaisesRegex(StateCorruptError, "gitlab manifest.*corrupt"):
            sync_gitlab(FakeGitLab([]), store, exact)

        self.assertIn(gone_key, store.objects)
        self.assertIn(ident.key, exact.rows)
        self.assertEqual(store.put_calls, [])
        self.assertEqual(store.delete_calls, [])
        self.assertEqual(exact.put_calls, [])
        self.assertEqual(exact.delete_calls, [])

    def test_identifier_change_updates_index(self):
        store, exact = FakeStore(), FakeExactIndex()
        sync([doc("a.md", ids=(Identifier("route", "/old"),))], store=store, exact=exact)
        sync([doc("a.md", ids=(Identifier("route", "/new"),))], store=store, exact=exact)
        self.assertNotIn("route#/old", exact.rows)
        self.assertIn("route#/new", exact.rows)

    def test_duplicate_identifier_is_not_indexed(self):
        # Two docs sharing an id → neither indexed.
        _r, _s, exact = sync(
            [doc("a.md", ids=(Identifier("route", "/x"),)), doc("b.md", ids=(Identifier("route", "/x"),))]
        )
        self.assertNotIn("route#/x", exact.rows)



class TestLostIdentifierClaim(unittest.TestCase):
    """Audit #9: a document that lost an identifier conflict claims it again once it is free."""

    IDENT = Identifier("route", "/x")

    def setUp(self):
        # a.md (repo r1) owns route#/x; b.md (repo r2) arrives later with the same claim and loses.
        self.store, self.exact = FakeStore(), FakeExactIndex()
        self.keep = doc("keep.md", repo="r1")
        self.winner = doc("a.md", repo="r1", ids=(self.IDENT,))
        self.loser = doc("b.md", repo="r2", ids=(self.IDENT,))
        sync([self.keep, self.winner], self.store, self.exact)
        sync([self.keep, self.winner, self.loser], self.store, self.exact)
        self.assertEqual(self.exact.rows[self.IDENT.key].path, "a.md")

    def test_the_loser_gets_the_identifier_after_the_winner_is_deleted(self):
        sync([self.keep, self.loser], self.store, self.exact)  # a.md deleted; r2 unchanged
        sync([self.keep, self.loser], self.store, self.exact)  # nothing changed at the source
        self.assertEqual(self.exact.rows[self.IDENT.key].path, "b.md")

    def test_the_loser_gets_the_identifier_after_the_winner_drops_it(self):
        dropped = doc("a.md", repo="r1", body="no identifier now")
        sync([self.keep, dropped, self.loser], self.store, self.exact)
        sync([self.keep, dropped, self.loser], self.store, self.exact)
        self.assertEqual(self.exact.rows[self.IDENT.key].path, "b.md")

    def test_a_steady_conflict_fetches_nothing(self):
        # Both claim route#/x in 1 step (same project): neither is indexed, and neither is read
        # again while both claim it.
        reads = []

        class Counting(FakeGitLab):
            def read_file(self, file):
                reads.append(file.path)
                return super().read_file(file)

        store, exact = FakeStore(), FakeExactIndex()
        docs = [doc("a.md", ids=(self.IDENT,)), doc("b.md", ids=(self.IDENT,))]
        sync_gitlab(Counting(docs), store, exact)
        reads.clear()
        store.put_calls.clear()
        sync_gitlab(Counting(docs), store, exact)
        self.assertEqual((reads, store.put_calls), ([], []))
        self.assertNotIn(self.IDENT.key, exact.rows)

    def test_the_lost_claim_is_kept_in_the_sync_state(self):
        stored = manifest.deserialize_manifest(self.store.objects[manifest.MANIFEST_KEY])
        b = stored.entries[content.s3_key_for("r2", "b.md")]
        self.assertEqual((b.identifiers, b.claimed), ((), (self.IDENT,)))


if __name__ == "__main__":
    unittest.main()
