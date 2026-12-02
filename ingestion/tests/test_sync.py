"""GitLab end to end through ``engine.import_batch`` (every project_or_space, ``tests/support/runs.import_all``) against in-memory fakes (zero AWS, ADR-0013):
the objects and removal markers a run writes, as observable writes rather than a plan."""
import json
import unittest

from common.engine import StateCorruptError, metadata_key
from gitlab_import import content
from gitlab_import.adapter import GitLabAdapter
from gitlab_import.models import Identifier
from tests.support.runs import import_all
from tests.support.sources import FakeGitLab, gitlab_doc as doc
from tests.support.stores import Store, stored_state


def attribute_of(store, path, name):
    metadata = json.loads(store.objects[metadata_key(content.s3_key_for("r", path))])
    value = metadata["metadataAttributes"].get(name, {}).get("value", {})
    return next(iter(value.values()), None)


def identifiers_of(store, path):
    return attribute_of(store, path, "identifiers")


def sync(docs, store=None, source=None):
    store = store or Store()
    result = import_all(GitLabAdapter(source or FakeGitLab(docs)), store)
    return result, store


class TestExportBatch(unittest.TestCase):
    def test_markdown_extensions_keep_distinct_case_sensitive_keys_and_remove_independently(self):
        store = Store()
        sync([doc("guide.md"), doc("guide.MD"), doc("mixed.Md")], store=store)
        for path in ("guide.md", "guide.MD", "mixed.Md"):
            key = content.s3_key_for("r", path)
            self.assertIn(key, store.objects)
            self.assertIn(metadata_key(key), store.objects)
            metadata = json.loads(store.objects[metadata_key(key)])
            self.assertEqual(metadata["metadataAttributes"]["url"]["value"]["stringValue"], f"http://u/{path}")
        sync([doc("guide.md"), doc("mixed.Md")], store=store)
        self.assertNotIn(content.s3_key_for("r", "guide.MD"), store.objects)
        self.assertIn(content.s3_key_for("r", "guide.md"), store.objects)

    def test_first_run_writes_body_metadata_file_and_state(self):
        result, store = sync([doc("a.md")])
        key = content.s3_key_for("r", "a.md")
        self.assertIn(key, store.objects)
        self.assertIn(metadata_key(key), store.objects)
        self.assertIn("r", store.checkpoints.objects)
        self.assertEqual(result.written, 1)

    def test_renamed_doc_writes_new_evidence_and_marks_old_evidence_removed(self):
        # A rename is a new key plus a deletion. The old document must not linger.
        store = Store()
        ident = Identifier("route", "/checkout")
        sync([doc("old-name.md", ids=(ident,))], store=store)
        old_key = content.s3_key_for("r", "old-name.md")
        new_key = content.s3_key_for("r", "new-name.md")

        result, _store = sync([doc("new-name.md", ids=(ident,))], store=store)

        self.assertEqual(result.marked_removed, 1)
        self.assertNotIn(old_key, store.objects)
        self.assertNotIn(metadata_key(old_key), store.objects)
        self.assertIn(new_key, store.objects)

    def test_identifiers_reach_the_metadata_file_as_kind_hash_value(self):
        # Evaluation drafting reads identifiers from the metadata file; the exact index is retired (D-268).
        _r, store = sync([doc("a.md", ids=(Identifier("service-repo", "payments"),))])
        self.assertEqual(identifiers_of(store, "a.md"), ["service-repo#payments"])

    def test_a_deleted_document_loses_its_body_and_metadata_file(self):
        store = Store()
        sync([doc("a.md", ids=(Identifier("route", "/checkout"),)), doc("b.md")], store=store)
        result, _store = sync([doc("b.md")], store=store)  # a.md deleted
        key = content.s3_key_for("r", "a.md")
        self.assertEqual(result.marked_removed, 1)
        self.assertNotIn(key, store.objects)
        self.assertNotIn(metadata_key(key), store.objects)

    def test_a_deprecated_document_is_flagged_in_its_metadata_file(self):
        # A deprecation closes the document for retrieval through the `deprecated` filter key.
        store = Store()
        ident = Identifier("route", "/checkout")
        sync([doc("a.md", body="current runbook", ids=(ident,))], store=store)
        self.assertFalse(attribute_of(store, "a.md", "deprecated"))
        sync([doc("a.md", body="---\nstatus: deprecated\n---\ncurrent runbook", ids=(ident,))], store=store)
        self.assertTrue(attribute_of(store, "a.md", "deprecated"))

    def test_corrupt_state_aborts_before_deleting_prior_evidence(self):
        # A source listing that no longer contains the document must not remove its S3 object
        # until an Owner restores or deletes the state.
        store = Store()
        ident = Identifier("route", "/checkout")
        sync([doc("gone.md", ids=(ident,))], store=store)
        gone_key = content.s3_key_for("r", "gone.md")
        store.checkpoints.objects["r"] = (b"{not json", "corrupt")
        store.puts.clear()
        store.deletes.clear()

        with self.assertRaisesRegex(StateCorruptError, "checkpoint is corrupt"):
            sync([], store=store)

        self.assertIn(gone_key, store.objects)

    def test_identifier_change_rewrites_the_metadata_file(self):
        store = Store()
        sync([doc("a.md", ids=(Identifier("route", "/old"),))], store=store)
        sync([doc("a.md", ids=(Identifier("route", "/new"),))], store=store)
        self.assertEqual(identifiers_of(store, "a.md"), ["route#/new"])

    def test_a_shared_identifier_stays_on_both_documents(self):
        _r, store = sync(
            [doc("a.md", ids=(Identifier("route", "/x"),)), doc("b.md", ids=(Identifier("route", "/x"),))]
        )
        self.assertEqual(identifiers_of(store, "a.md"), ["route#/x"])
        self.assertEqual(identifiers_of(store, "b.md"), ["route#/x"])


class TestCheckpointFromThePreviousRelease(unittest.TestCase):
    """D-268 keeps every checkpoint: an entry the previous release wrote still carries `identifiers`
    (its exact-index rows). The importer ignores that field, rewrites nothing and drops it on its next save."""

    def test_an_entry_with_retired_identifiers_loads_and_causes_no_rewrite(self):
        docs = [doc("a.md", ids=(Identifier("route", "/x"),)), doc("b.md")]
        store = Store()
        sync(docs, store=store)
        for name, (body, etag) in list(store.checkpoints.objects.items()):
            state = json.loads(body)
            for key, entry in state["entries"].items():
                entry["identifiers"] = [{"kind": "route", "value": "/x"}] if key.endswith("a.md") else []
            store.checkpoints.objects[name] = (json.dumps(state, sort_keys=True, separators=(",", ":")).encode(), etag)
        store.puts.clear()
        store.deletes.clear()

        result, _store = sync(docs, store=store)

        self.assertEqual((result.written, store.puts, store.deletes), (0, [], []))
        for body, _etag in store.checkpoints.objects.values():
            self.assertTrue(all("identifiers" not in e for e in json.loads(body)["entries"].values()))
