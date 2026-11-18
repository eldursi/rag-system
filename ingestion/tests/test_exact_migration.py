"""F5 regression: upgrading an existing deployment must migrate its exact-index rows.

The reader now rejects rows without `exactEvidenceVersion: 1`, so title-only legacy rows are
refused rather than cited as evidence - correct, and deliberately fail-closed. The gap was that
nothing ever rewrote them. Identifier puts are diffed against the prior manifest, so an UNCHANGED
document emits no identifier write, and a SHA-gated sync skips unchanged bodies entirely. A
Bedrock re-index does not help either: it re-reads S3 and never touches the DynamoDB exact table.
So on an upgraded deployment, every identifier belonging to a document nobody happened to edit
would return a backend error indefinitely.

The manifest version is the migration signal. A manifest written before the evidence contract
(version 2) means "the exact rows under this state predate `exactEvidenceVersion`", so the next
sync re-writes every eligible identifier once, WITHOUT rewriting bodies - migration must not
re-embed the corpus. Once the manifest is persisted at the current version the run is stable and
ordinary diffing resumes.

A genuinely empty destination account is unaffected: it has no manifest, so every identifier is
written as new anyway.
"""
from __future__ import annotations

import json
import unittest

from common import engine
from common.engine import StateCorruptError, content_sha
from gitlab_export import content, manifest
from gitlab_export.manifest import Manifest, ManifestEntry
from gitlab_export.models import Identifier, SourceDoc


def doc(path="a.md", repo="r", body="hello", title="A", ids=(("jira-key", "PROJ-1"),)):
    identifiers = tuple(Identifier(k, v) for k, v in ids)
    return SourceDoc(path, repo, "c1", body, f"http://u/{path}", title, identifiers)


def keys(docs):
    return frozenset(content.s3_key_for(d.repo, d.path) for d in docs)


def plan_sync(docs, prior: Manifest, seen=None):
    """The engine plan for ``docs`` read this run, against a loaded manifest."""
    return engine.plan_sync(
        [manifest.document_for(d) for d in docs], manifest.to_state(prior), keys(docs) if seen is None else seen
    )


def persisted(plan, prior: Manifest, seen, complete=True) -> Manifest:
    """The manifest the engine persists after ``plan``."""
    return manifest.from_state(engine.next_state(plan, manifest.to_state(prior), seen, complete))


def changes_anything(plan) -> bool:
    return (
        any(not d.unchanged for d in plan.docs)
        or bool(plan.tombstones)
        or bool(plan.identifier_puts)
        or bool(plan.identifier_deletes)
    )


def prior_manifest_for(docs, version):
    """The manifest a PREVIOUS run would have written for these exact docs - i.e. everything is
    unchanged, which is precisely the case that never migrated."""
    entries = {}
    for d in docs:
        s3_key = content.s3_key_for(d.repo, d.path)
        body = content.clean_markdown(d.content)
        sidecar = content.build_sidecar(d)
        entries[s3_key] = ManifestEntry(
            path=d.path,
            s3_key=s3_key,
            body_sha=content_sha(body),
            sidecar_sha=content_sha(sidecar),
            blob_id="",
            identifiers=d.identifiers,
        )
    return Manifest(entries=entries, version=version)


class TestLegacyManifestTriggersMigration(unittest.TestCase):
    def test_unchanged_docs_rewrite_their_identifiers_under_a_legacy_manifest(self):
        docs = [doc("a.md"), doc("b.md", ids=(("route", "/x"),))]
        plan = plan_sync(docs, prior_manifest_for(docs, manifest.LEGACY_EXACT_MANIFEST_VERSION))

        migrated = sorted(ident.key for ident, _ in plan.identifier_puts)
        self.assertEqual(migrated, ["jira-key#PROJ-1", "route#/x"])

    def test_migration_does_not_re_embed_the_corpus(self):
        # The whole point of I1: rewriting bodies would re-embed every unchanged document and cost
        # real money. Only the DynamoDB projection is rebuilt.
        docs = [doc("a.md")]
        plan = plan_sync(docs, prior_manifest_for(docs, manifest.LEGACY_EXACT_MANIFEST_VERSION))

        self.assertTrue(all(d.unchanged for d in plan.docs))
        self.assertEqual([d.document.key for d in plan.docs if d.write_body], [])
        self.assertEqual([d.document.key for d in plan.docs if d.write_sidecar], [])

    def test_a_second_run_is_stable(self):
        docs = [doc("a.md")]
        legacy = prior_manifest_for(docs, manifest.LEGACY_EXACT_MANIFEST_VERSION)
        first = plan_sync(docs, legacy)
        self.assertTrue(first.identifier_puts)  # migrated

        # Persist what that run would have written, then run again with nothing changed.
        saved = manifest.deserialize_manifest(
            manifest.serialize_manifest(persisted(first, legacy, keys(docs)))
        )
        self.assertEqual(saved.version, manifest.MANIFEST_VERSION)
        second = plan_sync(docs, saved)
        self.assertEqual(second.identifier_puts, ())
        self.assertFalse(changes_anything(second))

    def test_a_current_manifest_still_diffs_normally(self):
        docs = [doc("a.md")]
        plan = plan_sync(docs, prior_manifest_for(docs, manifest.MANIFEST_VERSION))
        self.assertEqual(plan.identifier_puts, ())

    def test_migration_does_not_resurrect_ineligible_documents(self):
        # A doc that is now deprecated or empty must not acquire an exact row just because a
        # migration is running - the evidence contract still governs which docs may own one.
        live = doc("a.md", ids=(("jira-key", "PROJ-1"),))
        gone = doc("b.md", body="", ids=(("route", "/x"),))  # body-empty → not exact-eligible
        docs = [live, gone]
        plan = plan_sync(docs, prior_manifest_for(docs, manifest.LEGACY_EXACT_MANIFEST_VERSION))

        self.assertEqual([ident.key for ident, _ in plan.identifier_puts], ["jira-key#PROJ-1"])
        self.assertIn(Identifier("route", "/x"), plan.identifier_deletes)

    def test_an_incomplete_migration_run_keeps_the_migration_window_open(self):
        """The defect this guards: a migration run that could not read every file still rewrote
        the manifest at the current version, closing the window forever. The identifiers of the
        unread documents were skipped (correctly - their evidence was not read) and then never
        migrated by any later run, because ordinary diffing emits no write for an unchanged doc.
        One transient GitLab 500 on the upgrade night was enough to strand them permanently."""
        a = doc("a.md", ids=(("jira-key", "PROJ-1"),))
        b = doc("b.md", ids=(("route", "/x"),))
        b_key = content.s3_key_for(b.repo, b.path)
        legacy = prior_manifest_for([a, b], manifest.LEGACY_EXACT_MANIFEST_VERSION)

        # Night one: b.md is listed but unreadable (seen, not read: the run is incomplete).
        seen = keys([a, b])
        first = plan_sync([a], legacy, seen)
        self.assertEqual([i.key for i, _ in first.identifier_puts], ["jira-key#PROJ-1"])

        saved = manifest.deserialize_manifest(
            manifest.serialize_manifest(persisted(first, legacy, seen, complete=False))
        )
        # The window must stay open: this run did not migrate everything it was responsible for.
        self.assertEqual(saved.version, manifest.LEGACY_EXACT_MANIFEST_VERSION)

        # Night two: b.md reads fine and is byte-identical. It must STILL migrate.
        second = plan_sync([a, b], saved)
        self.assertIn("route#/x", [i.key for i, _ in second.identifier_puts])

        # And now the window closes.
        done = manifest.deserialize_manifest(
            manifest.serialize_manifest(persisted(second, saved, keys([a, b])))
        )
        self.assertEqual(done.version, manifest.MANIFEST_VERSION)
        self.assertEqual(plan_sync([a, b], done).identifier_puts, ())

    def test_a_complete_migration_run_closes_the_window(self):
        docs = [doc("a.md")]
        legacy = prior_manifest_for(docs, manifest.LEGACY_EXACT_MANIFEST_VERSION)
        plan = plan_sync(docs, legacy)
        self.assertEqual(persisted(plan, legacy, keys(docs)).version, manifest.MANIFEST_VERSION)

    def test_migration_never_overwrites_a_preserved_owner(self):
        # b.md exists but could not be fetched this run (F3). Its row still points at a live doc
        # we merely failed to read, so migration must leave it alone rather than rewrite or delete
        # it from stale data.
        a = doc("a.md", ids=(("jira-key", "PROJ-1"),))
        b = doc("b.md", ids=(("route", "/x"),))
        b_key = content.s3_key_for(b.repo, b.path)
        plan = plan_sync([a], prior_manifest_for([a, b], manifest.LEGACY_EXACT_MANIFEST_VERSION), keys([a, b]))

        self.assertEqual([ident.key for ident, _ in plan.identifier_puts], ["jira-key#PROJ-1"])
        self.assertEqual(plan.identifier_deletes, ())


class TestVersionCompatibility(unittest.TestCase):
    def test_a_legacy_manifest_loads_rather_than_failing_closed(self):
        docs = [doc("a.md")]
        text = json.dumps(
            {
                "version": manifest.LEGACY_EXACT_MANIFEST_VERSION,
                "entries": [
                    {
                        "path": "a.md",
                        "s3_key": content.s3_key_for("r", "a.md"),
                        "body_sha": "x",
                        "sidecar_sha": "y",
                        "commit_sha": "c1",
                        "identifiers": [{"kind": "jira-key", "value": "PROJ-1"}],
                    }
                ],
            }
        )
        loaded = manifest.deserialize_manifest(text)
        self.assertEqual(loaded.version, manifest.LEGACY_EXACT_MANIFEST_VERSION)
        self.assertEqual(len(loaded.entries), 1)

    def test_an_unknown_version_still_refuses_to_sync(self):
        # Fail closed (D-50) must survive the migration path: a manifest we cannot interpret may not drive a
        # destructive reconciliation.
        for version in (1, 99, "2", None):
            with self.subTest(version=version):
                text = json.dumps({"version": version, "entries": []})
                with self.assertRaises(StateCorruptError):
                    manifest.deserialize_manifest(text)

    def test_a_new_manifest_is_written_at_the_current_version(self):
        payload = json.loads(manifest.serialize_manifest(Manifest()))
        self.assertEqual(payload["version"], manifest.MANIFEST_VERSION)
        self.assertGreater(manifest.MANIFEST_VERSION, manifest.LEGACY_EXACT_MANIFEST_VERSION)


if __name__ == "__main__":
    unittest.main()
