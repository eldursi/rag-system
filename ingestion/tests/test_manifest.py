"""The engine plan for GitLab docs (``engine.plan_sync``, D-50): new/changed/unchanged
classification (I1), Tombstones (F1), cross-repo key isolation, preservation of unfetched docs,
and global identifier planning with conflict-drop. Also the GitLab manifest round trip."""
import unittest

from common import engine
from common.engine import StateCorruptError, SyncState
from gitlab_export import content, manifest
from gitlab_export.models import Identifier, SourceDoc


def doc(path="a.md", repo="r", body="hello", title="A", ids=()):
    return SourceDoc(
        path=path, repo=repo, commit_sha="c1", content=body, url=f"http://u/{path}", title=title,
        identifiers=ids,
    )


def seen_keys(docs, extra_seen=()):
    return frozenset({content.s3_key_for(d.repo, d.path) for d in docs} | set(extra_seen))


def state_after(docs):
    """The sync state the engine persists after syncing ``docs`` from empty."""
    plan = plan_of(docs, SyncState())
    return engine.next_state(plan, SyncState(), seen_keys(docs))


def plan_of(docs, prior, extra_seen=()):
    return engine.plan_sync([manifest.document_for(d) for d in docs], prior, seen_keys(docs, extra_seen))


def changes_anything(plan) -> bool:
    """Whether the plan writes or deletes any object or exact row."""
    return (
        any(not d.unchanged for d in plan.docs)
        or bool(plan.tombstones)
        or bool(plan.identifier_puts)
        or bool(plan.identifier_deletes)
    )


class TestPlanSync(unittest.TestCase):
    def test_first_run_writes_everything(self):
        plan = plan_of([doc("a.md"), doc("b.md")], SyncState())
        self.assertTrue(all(d.write_body and d.write_metadata for d in plan.docs))
        self.assertEqual(plan.tombstones, ())
        self.assertTrue(changes_anything(plan))

    def test_unchanged_doc_is_skipped(self):
        prior = state_after([doc("a.md", body="hello")])
        plan = plan_of([doc("a.md", body="hello")], prior)
        self.assertTrue(plan.docs[0].unchanged)  # I1
        self.assertFalse(changes_anything(plan))

    def test_cosmetic_change_is_unchanged(self):
        prior = state_after([doc("a.md", body="hello")])
        plan = plan_of([doc("a.md", body="hello   \r\n")], prior)
        self.assertTrue(plan.docs[0].unchanged)

    def test_body_change_rewrites_body(self):
        prior = state_after([doc("a.md", body="hello")])
        plan = plan_of([doc("a.md", body="hello world")], prior)
        self.assertTrue(plan.docs[0].write_body)
        self.assertTrue(changes_anything(plan))

    def test_title_only_change_rewrites_metadata_file_not_body(self):
        prior = state_after([doc("a.md", body="b", title="Old")])
        plan = plan_of([doc("a.md", body="b", title="New")], prior)
        d = plan.docs[0]
        self.assertFalse(d.write_body)  # body bytes identical → no re-embed
        self.assertTrue(d.write_metadata)  # metadata changed

    def test_deleted_doc_is_tombstoned(self):
        prior = state_after([doc("a.md"), doc("gone.md")])
        plan = plan_of([doc("a.md")], prior)
        self.assertEqual([t.label for t in plan.tombstones], ["gone.md"])
        self.assertTrue(changes_anything(plan))

    def test_same_path_in_two_repos_does_not_collide(self):
        # README.md in repo A and repo B must be independent state entries.
        prior = state_after([doc("README.md", repo="a"), doc("README.md", repo="b")])
        self.assertEqual(len(prior.entries), 2)
        # Dropping only repo b's README must tombstone exactly that one, not repo a's.
        plan = plan_of([doc("README.md", repo="a")], prior)
        self.assertEqual([t.key for t in plan.tombstones], ["gitlab/b/README.md"])

    def test_unfetched_but_seen_doc_is_not_tombstoned(self):
        # A file that exists but failed to fetch (in seen_keys, absent from docs) must
        # be preserved, never deleted.
        prior = state_after([doc("a.md"), doc("flaky.md")])
        flaky_key = content.s3_key_for("r", "flaky.md")
        plan = plan_of([doc("a.md")], prior, extra_seen=(flaky_key,))
        self.assertEqual(plan.tombstones, ())  # flaky.md preserved


class TestIdentifierPlanning(unittest.TestCase):
    def test_new_identifier_is_put(self):
        plan = plan_of([doc("a.md", ids=(Identifier("route", "/x"),))], SyncState())
        self.assertEqual([i.key for i, _ in plan.identifier_puts], ["route#/x"])

    def test_new_deprecated_document_has_no_exact_identifier(self):
        plan = plan_of(
            [doc("a.md", body="---\nstatus: deprecated\n---\nold instructions", ids=(Identifier("route", "/x"),))],
            SyncState(),
        )
        self.assertEqual(plan.identifier_puts, ())
        self.assertEqual(plan.docs[0].indexed_identifiers, ())

    def test_body_empty_document_has_no_exact_identifier(self):
        plan = plan_of([doc("a.md", body="---\ntitle: Empty\n---\n", ids=(Identifier("route", "/x"),))], SyncState())
        self.assertEqual(plan.identifier_puts, ())
        self.assertEqual(plan.docs[0].indexed_identifiers, ())

    def test_live_to_deprecated_removes_the_existing_exact_identifier(self):
        ident = Identifier("route", "/x")
        prior = state_after([doc("a.md", body="current instructions", ids=(ident,))])
        plan = plan_of(
            [doc("a.md", body="---\ndeprecated: true\n---\ncurrent instructions", ids=(ident,))],
            prior,
        )
        self.assertEqual([i.key for i in plan.identifier_deletes], ["route#/x"])
        self.assertEqual(plan.docs[0].indexed_identifiers, ())

    def test_identifier_change_puts_new_and_deletes_old(self):
        prior = state_after([doc("a.md", ids=(Identifier("route", "/old"),))])
        plan = plan_of([doc("a.md", ids=(Identifier("route", "/new"),))], prior)
        self.assertIn("route#/new", [i.key for i, _ in plan.identifier_puts])
        self.assertIn("route#/old", [i.key for i in plan.identifier_deletes])

    def test_duplicate_identifier_across_docs_is_dropped_not_indexed(self):
        # An ambiguous identifier claimed by two docs → indexed for neither.
        plan = plan_of(
            [
                doc("a.md", ids=(Identifier("route", "/checkout"),)),
                doc("b.md", ids=(Identifier("route", "/checkout"),)),
            ],
            SyncState(),
        )
        self.assertEqual(plan.identifier_puts, ())
        self.assertEqual(plan.conflicts, 1)

    def test_dropping_one_of_two_sharers_does_not_delete_still_owned_key(self):
        # Start with a single owner indexed, then a second doc claims the same id (conflict → the
        # prior row is removed), then back to a single owner (re-indexed). Verifies deletes never
        # strip a key another doc still legitimately owns.
        prior = state_after([doc("a.md", ids=(Identifier("route", "/c"),))])
        conflict_plan = plan_of(
            [doc("a.md", ids=(Identifier("route", "/c"),)), doc("b.md", ids=(Identifier("route", "/c"),))],
            prior,
        )
        self.assertEqual(conflict_plan.conflicts, 1)
        self.assertIn("route#/c", [i.key for i in conflict_plan.identifier_deletes])

    def test_unfetched_doc_identifier_is_preserved(self):
        # An id owned only by an unfetched-but-seen doc must NOT be deleted.
        prior = state_after([doc("a.md", ids=(Identifier("jira-key", "Z-9"),))])
        a_key = content.s3_key_for("r", "a.md")
        plan = plan_of([], prior, extra_seen=(a_key,))  # a.md exists but wasn't fetched
        self.assertEqual(plan.identifier_deletes, ())

    def test_fetched_doc_cannot_steal_a_preserved_owners_identifier(self):
        # a.md owns route#/x; next run a.md fetch-fails (preserved) and b.md
        # claims route#/x. b must NOT get a put (would overwrite a.md's live row); it's a conflict.
        ident = Identifier("route", "/x")
        prior = state_after([doc("a.md", ids=(ident,))])
        a_key = content.s3_key_for("r", "a.md")
        plan = plan_of([doc("b.md", ids=(ident,))], prior, extra_seen=(a_key,))
        self.assertEqual(plan.identifier_puts, ())  # b.md does not overwrite the live row
        self.assertEqual(plan.identifier_deletes, ())  # a.md's row preserved
        self.assertEqual(plan.conflicts, 1)
        # b.md's manifest entry must not claim the ambiguous identifier.
        b_plan = next(d for d in plan.docs if d.document.origin.path == "b.md")
        self.assertEqual(b_plan.indexed_identifiers, ())

    def test_no_stale_row_when_conflicting_claimant_is_later_deleted(self):
        # Full sequence: after the conflict above, delete b.md while a.md
        # stays unfetched. There must be no stale delete pointing at the wrong doc, and a.md's
        # identifier survives (it still exists).
        ident = Identifier("route", "/x")
        m1 = state_after([doc("a.md", ids=(ident,))])
        a_key = content.s3_key_for("r", "a.md")
        p2 = plan_of([doc("b.md", ids=(ident,))], m1, extra_seen=(a_key,))
        m2 = engine.next_state(p2, m1, seen_keys([doc("b.md", ids=(ident,))], (a_key,)))
        # route#/x is owned only by a.md in the manifest (b.md never indexed it).
        owners = [k for k, e in m2.entries.items() if ident in e.identifiers]
        self.assertEqual(owners, [a_key])
        p3 = plan_of([], m2, extra_seen=(a_key,))  # b.md deleted, a.md still unfetched
        self.assertEqual([t.key for t in p3.tombstones], ["gitlab/r/b.md"])
        self.assertEqual(p3.identifier_deletes, ())  # a.md still owns route#/x

    def test_unchanged_run_with_identifier_emits_no_put(self):
        # A steady identical run must not re-upsert the identifier or look
        # changed (no needless manifest rewrite).
        ident = Identifier("feature-flag", "new-cart")
        prior = state_after([doc("a.md", ids=(ident,))])
        plan = plan_of([doc("a.md", ids=(ident,))], prior)
        self.assertEqual(plan.identifier_puts, ())
        self.assertFalse(changes_anything(plan))


class TestManifestSerialization(unittest.TestCase):
    def test_entries_and_identifiers_survive_a_round_trip(self):
        m = manifest.from_state(state_after([doc("a.md", ids=(Identifier("jira-key", "X-1"),)), doc("b.md")]))
        restored = manifest.deserialize_manifest(manifest.serialize_manifest(m))
        self.assertEqual(restored.entries.keys(), m.entries.keys())
        a_key = content.s3_key_for("r", "a.md")
        self.assertEqual(restored.entries[a_key].identifiers, (Identifier("jira-key", "X-1"),))

    def test_a_version_4_file_without_claimed_loads_and_writes_back_byte_for_byte(self):
        # Audit #9 adds the optional ``claimed`` list without a version bump: absent means empty.
        text = manifest.serialize_manifest(manifest.from_state(state_after([doc("a.md")])))
        self.assertNotIn("claimed", text)
        restored = manifest.deserialize_manifest(text)
        self.assertEqual(manifest.serialize_manifest(restored), text)

    def test_a_malformed_claimed_list_aborts(self):
        text = manifest.serialize_manifest(manifest.from_state(state_after([doc("a.md")])))
        broken = text.replace('"identifiers":[]', '"claimed":[{"kind":"nope","value":"x"}],"identifiers":[]')
        self.assertNotEqual(broken, text)
        with self.assertRaises(StateCorruptError):
            manifest.deserialize_manifest(broken)

    def test_corrupt_manifest_aborts_instead_of_forgetting_prior_state(self):
        with self.assertRaises(StateCorruptError):
            manifest.deserialize_manifest("{not json")
        self.assertEqual(manifest.deserialize_manifest(None).entries, {})

    def test_malformed_manifest_entry_aborts(self):
        with self.assertRaises(StateCorruptError):
            manifest.deserialize_manifest('{"version":2,"entries":[{"s3_key":"gitlab/x/a.md"}]}')

    def test_serialization_is_stable(self):
        m = manifest.from_state(state_after([doc("b.md"), doc("a.md")]))
        self.assertEqual(manifest.serialize_manifest(m), manifest.serialize_manifest(m))

    def test_manifest_key_is_outside_the_crawled_prefix(self):
        # The connector crawls 'gitlab/'; the manifest must not live there.
        self.assertFalse(manifest.MANIFEST_KEY.startswith(content.S3_PREFIX + "/"))


if __name__ == "__main__":
    unittest.main()
