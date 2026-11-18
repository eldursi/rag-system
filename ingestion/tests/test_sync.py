"""GitLab end to end through ``engine.run_sync`` against in-memory fakes (zero AWS, ADR-0013).
Pins AGENTS.md rule 7 (SHA gate I1 and Tombstones, D-50) and the KB trigger on every run, as
observable writes rather than a plan."""
import unittest

from common.engine import StateCorruptError, sidecar_key
from gitlab_export import content, manifest
from gitlab_export.models import Identifier, SourceDoc
from tests.fakes import FakeExactIndex, FakeGitLab, FakeKbSync, FakeStore, sync_gitlab


def doc(path="a.md", repo="r", body="hello", title="A", ids=()):
    return SourceDoc(path, repo, "c1", body, f"http://u/{path}", title, ids)


def sync(docs, store=None, exact=None, kb=None):
    store = store or FakeStore()
    exact = exact or FakeExactIndex()
    kb = kb or FakeKbSync()
    result = sync_gitlab(FakeGitLab(docs), store, exact, kb)
    return result, store, exact, kb


class TestRunSync(unittest.TestCase):
    def test_first_run_writes_md_sidecar_manifest_and_triggers_ingest(self):
        result, store, _exact, kb = sync([doc("a.md")])
        key = content.s3_key_for("r", "a.md")
        self.assertIn(key, store.objects)
        self.assertIn(sidecar_key(key), store.objects)
        self.assertIn(manifest.MANIFEST_KEY, store.objects)
        self.assertEqual(result.written, 1)
        self.assertEqual(kb.ingest_count, 1)

    def test_second_identical_run_writes_nothing_but_still_triggers_ingest(self):
        # I1 governs our WRITES; the KB trigger is called every run so a failed async job
        # self-heals. So: no .md / sidecar / manifest rewrite, but StartIngestionJob is still called.
        store = FakeStore()
        sync([doc("a.md", body="hello")], store=store)
        store.put_calls.clear()
        result, _s, _e, kb = sync([doc("a.md", body="hello")], store=store)
        self.assertEqual(store.put_calls, [])  # nothing rewritten, not even the manifest (I1)
        self.assertEqual(result.unchanged, 0)  # not even fetched: the HEAD SHA is unchanged (D-77)
        self.assertEqual(result.written, 0)
        self.assertTrue(result.ingest_triggered)
        self.assertEqual(kb.ingest_count, 1)

    def test_changed_doc_rewrites_and_triggers_ingest(self):
        store = FakeStore()
        sync([doc("a.md", body="v1")], store=store)
        result, _s, _e, _kb = sync([doc("a.md", body="v2")], store=store)
        self.assertEqual(result.written, 1)
        self.assertTrue(result.ingest_triggered)

    def test_failed_start_ingestion_job_self_heals_on_next_run(self):
        # A StartIngestionJob failure must not permanently stall the KB. Because the trigger is
        # called every run, the next run re-triggers even with no content change.
        class BoomKb:
            def __init__(self):
                self.calls = 0

            def start_ingest(self):
                self.calls += 1
                raise RuntimeError("StartIngestionJob boom")

        store, boom = FakeStore(), BoomKb()
        with self.assertRaises(RuntimeError):
            sync_gitlab(FakeGitLab([doc("a.md")]), store, FakeExactIndex(), boom)
        # Objects + manifest were written before the trigger; the trigger failed.
        self.assertIn(content.s3_key_for("r", "a.md"), store.objects)
        result, _s, _e, kb = sync([doc("a.md")], store=store)  # healthy KB, no content change
        self.assertTrue(result.ingest_triggered)
        self.assertEqual(kb.ingest_count, 1)

    def test_deleted_doc_is_tombstoned_and_objects_removed(self):
        store = FakeStore()
        sync([doc("a.md"), doc("gone.md")], store=store)
        gone_key = content.s3_key_for("r", "gone.md")
        result, _s, _e, _kb = sync([doc("a.md")], store=store)
        self.assertEqual(result.tombstoned, 1)
        self.assertNotIn(gone_key, store.objects)
        self.assertNotIn(sidecar_key(gone_key), store.objects)

    def test_renamed_doc_writes_new_evidence_and_tombstones_old_evidence(self):
        # P3-text: a rename is a new key plus a deletion. The old evidence must not linger.
        store, exact = FakeStore(), FakeExactIndex()
        ident = Identifier("route", "/checkout")
        sync([doc("old-name.md", ids=(ident,))], store=store, exact=exact)
        old_key = content.s3_key_for("r", "old-name.md")
        new_key = content.s3_key_for("r", "new-name.md")

        result, _store, exact, _kb = sync(
            [doc("new-name.md", ids=(ident,))], store=store, exact=exact
        )

        self.assertEqual(result.tombstoned, 1)
        self.assertNotIn(old_key, store.objects)
        self.assertNotIn(sidecar_key(old_key), store.objects)
        self.assertIn(new_key, store.objects)
        self.assertEqual(exact.rows[ident.key].path, "new-name.md")

    def test_exact_index_written_and_keys_match_lookup_scheme(self):
        ident = Identifier("service-repo", "payments")
        _r, _s, exact, _kb = sync([doc("a.md", ids=(ident,))])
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
        result, _store, exact, _kb = sync(
            [doc("a.md", body="---\nstatus: deprecated\n---\ncurrent runbook", ids=(ident,))],
            store=store,
            exact=exact,
        )
        self.assertEqual(result.identifiers_removed, 1)
        self.assertNotIn(ident.key, exact.rows)

    def test_corrupt_manifest_aborts_before_deleting_prior_evidence_or_exact_rows(self):
        # Fail closed (D-50): never infer deletion ownership from corrupt state. A source listing that
        # no longer contains the document must not remove its S3 evidence or exact row until an
        # operator restores/reconciles a trustworthy manifest.
        store, exact, kb = FakeStore(), FakeExactIndex(), FakeKbSync()
        ident = Identifier("route", "/checkout")
        sync([doc("gone.md", ids=(ident,))], store=store, exact=exact, kb=kb)
        gone_key = content.s3_key_for("r", "gone.md")
        store.objects[manifest.MANIFEST_KEY] = "{not json"
        store.put_calls.clear()
        store.delete_calls.clear()
        exact.put_calls.clear()
        exact.delete_calls.clear()
        prior_ingest_count = kb.ingest_count

        with self.assertRaisesRegex(StateCorruptError, "gitlab manifest.*corrupt"):
            sync_gitlab(FakeGitLab([]), store, exact, kb)

        self.assertIn(gone_key, store.objects)
        self.assertIn(ident.key, exact.rows)
        self.assertEqual(store.put_calls, [])
        self.assertEqual(store.delete_calls, [])
        self.assertEqual(exact.put_calls, [])
        self.assertEqual(exact.delete_calls, [])
        self.assertEqual(kb.ingest_count, prior_ingest_count)

    def test_identifier_change_updates_index(self):
        store, exact = FakeStore(), FakeExactIndex()
        sync([doc("a.md", ids=(Identifier("route", "/old"),))], store=store, exact=exact)
        sync([doc("a.md", ids=(Identifier("route", "/new"),))], store=store, exact=exact)
        self.assertNotIn("route#/old", exact.rows)
        self.assertIn("route#/new", exact.rows)

    def test_duplicate_identifier_is_not_indexed(self):
        # Two docs sharing an id → neither indexed; conflict counted.
        result, _s, exact, _kb = sync(
            [doc("a.md", ids=(Identifier("route", "/x"),)), doc("b.md", ids=(Identifier("route", "/x"),))]
        )
        self.assertNotIn("route#/x", exact.rows)
        self.assertEqual(result.conflicts, 1)


if __name__ == "__main__":
    unittest.main()
