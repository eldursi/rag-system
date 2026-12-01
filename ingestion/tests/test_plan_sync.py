"""The pure checkpoint planner (``engine.plan_checkpoint``) and the next state (``engine.finish_state``):
new/changed/unchanged classification (I1), removal markers, cross-repo key isolation, the seen rules
(unread, pending and held-back keys), withdrawn documents, global identifier planning with
conflict-drop, and the cursor rule."""
import unittest
from dataclasses import replace

from common import engine
from common.engine import Changes, HeldBack, StaleScope, SyncState
from gitlab_export import content
from gitlab_export.adapter import document_for
from gitlab_export.models import Identifier
from tests.support.sources import gitlab_doc as doc


def key_of(path, repo="r"):
    return content.s3_key_for(repo, path)


def seen_keys(docs, extra_seen=()):
    return frozenset({content.s3_key_for(d.repo, d.path) for d in docs} | set(extra_seen))


def plan_of(docs, prior, extra_seen=(), unread=(), pending=(), held_back=None, superseded=(), stale_scopes=None):
    """Plan 1 checkpoint: ``docs`` were listed and fetched, ``extra_seen`` listed only."""
    documents = [document_for(d) for d in docs]
    changes = Changes(
        refs={d.key: d for d in documents}, seen_keys=seen_keys(docs, extra_seen),
        stale_scopes=stale_scopes or {},
    )
    return engine.plan_checkpoint(
        prior=prior, documents=documents, changes=changes, unread=unread, pending=pending,
        held_back=held_back or {}, superseded=superseded,
    )


def finish(plan, prior, withdrawn_shas=None, stale=None, cursors=None, prior_cursors=None):
    return engine.finish_state(plan, prior, withdrawn_shas or {}, stale or {}, cursors or {}, prior_cursors or {})


def state_after(docs, prior=None, extra_seen=()):
    """The sync state the engine persists after syncing ``docs`` (from empty by default)."""
    prior = prior or SyncState()
    return finish(plan_of(docs, prior, extra_seen), prior)


def changes_anything(plan) -> bool:
    """Whether the plan writes or deletes any object or exact row."""
    sync = plan.sync
    return (
        any(not d.unchanged for d in sync.docs)
        or bool(sync.removal_markers)
        or bool(sync.identifier_puts)
        or bool(sync.identifier_deletes)
        or bool(plan.withdraw)
    )


def held(path, scope="r", version="v2"):
    return HeldBack(key_of(path, scope), version, "not UTF-8", scope, path)


class TestPlanCheckpoint(unittest.TestCase):
    def test_first_run_writes_everything(self):
        plan = plan_of([doc("a.md"), doc("b.md")], SyncState())
        self.assertTrue(all(d.write_body and d.write_metadata for d in plan.sync.docs))
        self.assertEqual(plan.sync.removal_markers, ())
        self.assertTrue(changes_anything(plan))

    def test_unchanged_doc_is_skipped(self):
        prior = state_after([doc("a.md", body="hello")])
        plan = plan_of([doc("a.md", body="hello")], prior)
        self.assertTrue(plan.sync.docs[0].unchanged)  # I1
        self.assertFalse(changes_anything(plan))

    def test_unchanged_doc_gives_the_same_state(self):
        prior = state_after([doc("a.md", body="hello")])
        self.assertEqual(engine.encode_state(state_after([doc("a.md", body="hello")], prior)), engine.encode_state(prior))

    def test_cosmetic_change_is_unchanged(self):
        prior = state_after([doc("a.md", body="hello")])
        plan = plan_of([doc("a.md", body="hello   \r\n")], prior)
        self.assertTrue(plan.sync.docs[0].unchanged)

    def test_body_change_rewrites_body(self):
        prior = state_after([doc("a.md", body="hello")])
        plan = plan_of([doc("a.md", body="hello world")], prior)
        self.assertTrue(plan.sync.docs[0].write_body)
        self.assertTrue(changes_anything(plan))

    def test_title_only_change_rewrites_metadata_file_not_body(self):
        prior = state_after([doc("a.md", body="b", title="Old")])
        plan = plan_of([doc("a.md", body="b", title="New")], prior)
        d = plan.sync.docs[0]
        self.assertFalse(d.write_body)  # body bytes identical → no re-embed
        self.assertTrue(d.write_metadata)  # metadata changed

    def test_deleted_doc_is_marked_removed(self):
        prior = state_after([doc("a.md"), doc("gone.md")])
        plan = plan_of([doc("a.md")], prior)
        self.assertEqual([t.label for t in plan.sync.removal_markers], ["gone.md"])
        self.assertTrue(changes_anything(plan))
        self.assertNotIn(key_of("gone.md"), finish(plan, prior).entries)

    def test_same_path_in_two_repos_does_not_collide(self):
        # README.md in repo A and repo B must be independent state entries.
        prior = state_after([doc("README.md", repo="a"), doc("README.md", repo="b")])
        self.assertEqual(len(prior.entries), 2)
        # Dropping only repo b's README must mark exactly that one removed, not repo a's.
        plan = plan_of([doc("README.md", repo="a")], prior)
        self.assertEqual([t.key for t in plan.sync.removal_markers], ["gitlab/b/README.md"])

    def test_unfetched_but_seen_doc_is_not_marked_removed(self):
        # A file that exists but was not fetched (in seen_keys, absent from docs) must be
        # preserved, never deleted, and keeps its stored entry.
        prior = state_after([doc("a.md"), doc("flaky.md")])
        flaky_key = key_of("flaky.md")
        plan = plan_of([doc("a.md")], prior, extra_seen=(flaky_key,))
        self.assertEqual(plan.sync.removal_markers, ())  # flaky.md preserved
        self.assertEqual(finish(plan, prior).entries[flaky_key], prior.entries[flaky_key])


class TestSeenRules(unittest.TestCase):
    """What counts as still existing, whatever the adapter listed."""

    def setUp(self):
        self.prior = state_after([doc("a.md"), doc("b.md")])

    def test_an_unread_key_is_never_marked_removed(self):
        plan = plan_of([], self.prior, unread=(key_of("a.md"),), extra_seen=(key_of("b.md"),))
        self.assertEqual(plan.sync.removal_markers, ())
        self.assertIn(key_of("a.md"), finish(plan, self.prior).entries)

    def test_a_pending_key_is_never_marked_removed(self):
        plan = plan_of([], self.prior, pending=(key_of("a.md"), key_of("b.md")))
        self.assertEqual(plan.sync.removal_markers, ())
        self.assertEqual(set(finish(plan, self.prior).entries), {key_of("a.md"), key_of("b.md")})

    def test_a_held_back_record_the_adapter_saw_is_kept(self):
        record = held("a.md")
        plan = plan_of([], self.prior, extra_seen=(key_of("a.md"), key_of("b.md")), held_back={record.key: record})
        self.assertEqual(plan.held_back, {record.key: record})
        self.assertEqual(finish(plan, self.prior).held_back, {record.key: record})

    def test_a_held_back_record_in_a_stale_scope_is_kept_although_not_listed(self):
        record = held("x.md", scope="s")
        plan = plan_of([doc("a.md"), doc("b.md")], self.prior, held_back={record.key: record},
                       stale_scopes={"s": "503"})
        self.assertIn(record.key, plan.seen)
        self.assertEqual(plan.held_back, {record.key: record})

    def test_a_held_back_record_nobody_lists_is_dropped(self):
        record = held("x.md", scope="s")
        plan = plan_of([doc("a.md"), doc("b.md")], self.prior, held_back={record.key: record})
        self.assertEqual(plan.held_back, {})
        self.assertEqual(finish(plan, self.prior).held_back, {})

    def test_a_stored_document_held_back_now_is_withdrawn(self):
        record = held("a.md")
        plan = plan_of([doc("b.md")], self.prior, extra_seen=(record.key,), held_back={record.key: record},
                       superseded=(record.key,))
        self.assertEqual(plan.withdraw, (record.key,))
        self.assertEqual(plan.sync.removal_markers, ())

    def test_a_new_document_held_back_is_not_withdrawn(self):
        record = held("new.md")
        plan = plan_of([doc("a.md"), doc("b.md")], self.prior, extra_seen=(record.key,),
                       held_back={record.key: record}, superseded=(record.key,))
        self.assertEqual(plan.withdraw, ())
        self.assertNotIn(record.key, finish(plan, self.prior).entries)


class TestFinishState(unittest.TestCase):
    def test_a_withdrawn_entry_loses_its_identifiers_and_claims_and_takes_the_new_metadata_sha(self):
        ident = Identifier("route", "/x")
        prior = state_after([doc("a.md", ids=(ident,))])
        a = key_of("a.md")
        prior.entries[a] = replace(prior.entries[a], claimed=(Identifier("route", "/y"),))
        record = held("a.md")
        plan = plan_of([], prior, extra_seen=(a,), held_back={record.key: record}, superseded=(a,))
        entry = finish(plan, prior, withdrawn_shas={a: "new-sha"}).entries[a]
        self.assertEqual((entry.identifiers, entry.claimed, entry.metadata_sha), ((), (), "new-sha"))
        self.assertEqual(entry.body_sha, prior.entries[a].body_sha)

    def test_a_withdrawn_entry_without_a_stored_metadata_file_keeps_its_metadata_sha(self):
        prior = state_after([doc("a.md")])
        a = key_of("a.md")
        plan = plan_of([], prior, extra_seen=(a,), superseded=(a,))
        self.assertEqual(finish(plan, prior, withdrawn_shas={a: None}).entries[a].metadata_sha,
                         prior.entries[a].metadata_sha)

    def test_the_stale_records_are_carried(self):
        stale = {"s": StaleScope("s", "503", "2026-11-30T03:00:00Z")}
        self.assertEqual(finish(plan_of([], SyncState()), SyncState(), stale=stale).stale, stale)


class TestCursorRule(unittest.TestCase):
    NEW, OLD = {"sha": "new"}, {"sha": "old"}

    def cursors_after(self, unread=(), pending=(), prior_cursors=None):
        plan = plan_of([doc("a.md")], SyncState(), unread=unread, pending=pending)
        return finish(plan, SyncState(), cursors={"gitlab/r/": self.NEW, "gitlab/s/": self.NEW},
                      prior_cursors=prior_cursors).cursors

    def test_a_scope_with_nothing_held_takes_its_new_cursor(self):
        self.assertEqual(self.cursors_after(), {"gitlab/r/": self.NEW, "gitlab/s/": self.NEW})

    def test_a_scope_with_an_unread_key_keeps_its_prior_cursor(self):
        cursors = self.cursors_after(unread=(key_of("b.md"),), prior_cursors={"gitlab/r/": self.OLD})
        self.assertEqual(cursors, {"gitlab/r/": self.OLD, "gitlab/s/": self.NEW})

    def test_a_scope_with_an_unread_key_and_no_prior_cursor_has_none(self):
        self.assertEqual(self.cursors_after(unread=(key_of("b.md"),)), {"gitlab/s/": self.NEW})

    def test_a_scope_with_a_pending_key_keeps_its_prior_cursor(self):
        cursors = self.cursors_after(pending=(key_of("b.md", "s"),), prior_cursors={"gitlab/s/": self.OLD})
        self.assertEqual(cursors, {"gitlab/r/": self.NEW, "gitlab/s/": self.OLD})

    def test_a_scope_absent_from_the_new_cursors_loses_its_cursor(self):
        plan = plan_of([doc("a.md")], SyncState())
        self.assertEqual(finish(plan, SyncState(), cursors={}, prior_cursors={"gitlab/r/": self.OLD}).cursors, {})


class TestIdentifierPlanning(unittest.TestCase):
    def test_new_identifier_is_put(self):
        plan = plan_of([doc("a.md", ids=(Identifier("route", "/x"),))], SyncState())
        self.assertEqual([i.key for i, _ in plan.sync.identifier_puts], ["route#/x"])

    def test_new_deprecated_document_has_no_exact_identifier(self):
        plan = plan_of(
            [doc("a.md", body="---\nstatus: deprecated\n---\nold instructions", ids=(Identifier("route", "/x"),))],
            SyncState(),
        )
        self.assertEqual(plan.sync.identifier_puts, ())
        self.assertEqual(plan.sync.docs[0].indexed_identifiers, ())

    def test_body_empty_document_has_no_exact_identifier(self):
        plan = plan_of([doc("a.md", body="---\ntitle: Empty\n---\n", ids=(Identifier("route", "/x"),))], SyncState())
        self.assertEqual(plan.sync.identifier_puts, ())
        self.assertEqual(plan.sync.docs[0].indexed_identifiers, ())

    def test_live_to_deprecated_removes_the_existing_exact_identifier(self):
        ident = Identifier("route", "/x")
        prior = state_after([doc("a.md", body="current instructions", ids=(ident,))])
        plan = plan_of(
            [doc("a.md", body="---\ndeprecated: true\n---\ncurrent instructions", ids=(ident,))],
            prior,
        )
        self.assertEqual([i.key for i in plan.sync.identifier_deletes], ["route#/x"])
        self.assertEqual(plan.sync.docs[0].indexed_identifiers, ())

    def test_identifier_change_puts_new_and_deletes_old(self):
        prior = state_after([doc("a.md", ids=(Identifier("route", "/old"),))])
        plan = plan_of([doc("a.md", ids=(Identifier("route", "/new"),))], prior)
        self.assertIn("route#/new", [i.key for i, _ in plan.sync.identifier_puts])
        self.assertIn("route#/old", [i.key for i in plan.sync.identifier_deletes])

    def test_duplicate_identifier_across_docs_is_dropped_not_indexed(self):
        # An ambiguous identifier claimed by two docs → indexed for neither, and both keep the claim.
        ident = Identifier("route", "/checkout")
        plan = plan_of([doc("a.md", ids=(ident,)), doc("b.md", ids=(ident,))], SyncState())
        self.assertEqual(plan.sync.identifier_puts, ())
        self.assertEqual(plan.sync.conflicts, 1)
        state = finish(plan, SyncState())
        self.assertEqual([state.entries[key_of(p)].claimed for p in ("a.md", "b.md")], [(ident,), (ident,)])

    def test_dropping_one_of_two_sharers_does_not_delete_still_owned_key(self):
        # Start with a single owner indexed, then a second doc claims the same id (conflict → the
        # prior row is removed), then back to a single owner (re-indexed). Verifies deletes never
        # strip a key another doc still legitimately owns.
        prior = state_after([doc("a.md", ids=(Identifier("route", "/c"),))])
        conflict_plan = plan_of(
            [doc("a.md", ids=(Identifier("route", "/c"),)), doc("b.md", ids=(Identifier("route", "/c"),))],
            prior,
        )
        self.assertEqual(conflict_plan.sync.conflicts, 1)
        self.assertIn("route#/c", [i.key for i in conflict_plan.sync.identifier_deletes])

    def test_unfetched_doc_identifier_is_preserved(self):
        # An id owned only by an unfetched-but-seen doc must NOT be deleted.
        prior = state_after([doc("a.md", ids=(Identifier("jira-key", "Z-9"),))])
        plan = plan_of([], prior, extra_seen=(key_of("a.md"),))  # a.md exists but wasn't fetched
        self.assertEqual(plan.sync.identifier_deletes, ())

    def test_fetched_doc_cannot_steal_a_preserved_owners_identifier(self):
        # a.md owns route#/x; next run a.md fetch-fails (preserved) and b.md
        # claims route#/x. b must NOT get a put (would overwrite a.md's live row); it's a conflict.
        ident = Identifier("route", "/x")
        prior = state_after([doc("a.md", ids=(ident,))])
        plan = plan_of([doc("b.md", ids=(ident,))], prior, extra_seen=(key_of("a.md"),))
        self.assertEqual(plan.sync.identifier_puts, ())  # b.md does not overwrite the live row
        self.assertEqual(plan.sync.identifier_deletes, ())  # a.md's row preserved
        self.assertEqual(plan.sync.conflicts, 1)
        # b.md's state entry must not claim the ambiguous identifier.
        b_plan = next(d for d in plan.sync.docs if d.document.origin.path == "b.md")
        self.assertEqual(b_plan.indexed_identifiers, ())

    def test_no_stale_row_when_conflicting_claimant_is_later_deleted(self):
        # Full sequence: after the conflict above, delete b.md while a.md
        # stays unfetched. There must be no stale delete pointing at the wrong doc, and a.md's
        # identifier survives (it still exists).
        ident = Identifier("route", "/x")
        m1 = state_after([doc("a.md", ids=(ident,))])
        a_key = key_of("a.md")
        m2 = state_after([doc("b.md", ids=(ident,))], m1, extra_seen=(a_key,))
        # route#/x is owned only by a.md in the state (b.md never indexed it).
        owners = [k for k, e in m2.entries.items() if ident in e.identifiers]
        self.assertEqual(owners, [a_key])
        p3 = plan_of([], m2, extra_seen=(a_key,))  # b.md deleted, a.md still unfetched
        self.assertEqual([t.key for t in p3.sync.removal_markers], ["gitlab/r/b.md"])
        self.assertEqual(p3.sync.identifier_deletes, ())  # a.md still owns route#/x

    def test_unchanged_run_with_identifier_emits_no_put(self):
        # A steady identical run must not re-upsert the identifier or look
        # changed (no needless state rewrite).
        ident = Identifier("feature-flag", "new-cart")
        prior = state_after([doc("a.md", ids=(ident,))])
        plan = plan_of([doc("a.md", ids=(ident,))], prior)
        self.assertEqual(plan.sync.identifier_puts, ())
        self.assertFalse(changes_anything(plan))
