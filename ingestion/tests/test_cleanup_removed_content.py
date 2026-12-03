"""Removed-project_or_space cleanup is bounded, resumable and never touches a configured project_or_space."""
import json
from datetime import datetime, timezone
import unittest

from common.cleanup_removed_content import CleanupUnsafe, cleanup_removed_content
from common.engine import Identifier, StateEntry, ImportCheckpoint, encode_checkpoint
from common.checkpoint_store import CheckpointConflict
from common.checkpoint_claim import claim_checkpoint
from tests.support.stores import Store


NOW = datetime(2026, 12, 2, tzinfo=timezone.utc)


class Adapter:
    name = "gitlab"
    checkpoint_prefix = "ingestion-state/gitlab/"
    key_prefix = "gitlab/"
    cursor_fields = ("sha",)
    optional_cursor_fields = ()
    projects_or_spaces = ("group/kept",)

    def document_prefix(self, project_or_space):
        return f"gitlab/{project_or_space}/"


class Checkpoints:
    def __init__(self, data):
        self.data = {project_or_space: (body, '"1"') for project_or_space, body in data.items()}
        self.fail_write_after = None
        self.writes = 0

    def list_projects_or_spaces(self):
        return list(self.data)

    def read(self, project_or_space):
        return self.data.get(project_or_space, (None, None))

    def write(self, project_or_space, body, etag):
        self.writes += 1
        if self.writes == self.fail_write_after:
            raise RuntimeError("lost write")
        assert self.data[project_or_space][1] == etag
        new_etag = f'"{self.writes + 1}"'
        self.data[project_or_space] = (body, new_etag)
        return new_etag

    def delete(self, project_or_space, etag):
        assert self.data[project_or_space][1] == etag
        del self.data[project_or_space]


def state(*keys):
    ident = Identifier("jira-key", "ABC-1")
    return encode_checkpoint(ImportCheckpoint(entries={key: StateEntry(key, "body", "metadata") for key in keys}))


class CleanupTest(unittest.TestCase):
    def setUp(self):
        self.adapter = Adapter()
        self.objects = Store()
        self.owner_checks = 0

    def assert_owner(self):
        self.owner_checks += 1

    def clean(self, checkpoints, limit=500, should_stop=lambda: False, now=NOW, invocation="cleanup-invocation"):
        return cleanup_removed_content(self.adapter, checkpoints, self.objects, self.assert_owner, limit,
                                      should_stop, invocation, "2030-01-01T00:00:00Z", now=now)

    def test_configured_scope_untouched_and_removed_scope_deletes_only_its_rows(self):
        removed = "gitlab/group/removed/a.md"
        kept = "gitlab/group/kept/a.md"
        checkpoints = Checkpoints({"group/removed": state(removed), "group/kept": state(kept)})
        for key in (removed, kept):
            self.objects.objects[key] = b"body"
            self.objects.objects[key + ".metadata.json"] = b"metadata"
        self.assertEqual(self.clean(checkpoints), {"status": "done", "unrepaired": 0})
        self.assertNotIn("group/removed", checkpoints.data)
        self.assertIn("group/kept", checkpoints.data)
        self.assertEqual(self.objects.deletes, [removed + ".metadata.json", removed, "ingestion-state/gitlab/listings/group%2Fremoved.json"])
        self.assertIn(kept, self.objects.objects)
        self.assertGreater(self.owner_checks, 0)

    def test_bounded_cleanup_resumes_and_keeps_extra_checkpoint_fields(self):
        keys = [f"gitlab/group/removed/{i}.md" for i in range(3)]
        raw = json.loads(state(*keys))
        raw["continuation"] = {"page": "next"}
        checkpoints = Checkpoints({"group/removed": json.dumps(raw).encode()})
        self.assertEqual(self.clean(checkpoints, limit=2), {"status": "more", "unrepaired": 0})
        rest = json.loads(checkpoints.data["group/removed"][0])
        self.assertEqual(list(rest["entries"]), [keys[2]])
        self.assertEqual(rest["continuation"], {"page": "next"})
        self.assertEqual(self.clean(checkpoints, limit=2), {"status": "done", "unrepaired": 0})
        self.assertNotIn("group/removed", checkpoints.data)

    def test_a_removed_scopes_saved_listing_is_deleted_with_its_checkpoint(self):
        checkpoints = Checkpoints({"group/removed": state("gitlab/group/removed/a.md")})
        self.assertEqual(self.clean(checkpoints), {"status": "done", "unrepaired": 0})
        self.assertIn("ingestion-state/gitlab/listings/group%2Fremoved.json", self.objects.deletes)

    def test_a_configured_scope_left_with_a_claim_is_counted_unrepaired_and_untouched(self):
        torn = json.loads(state("gitlab/group/kept/a.md"))
        torn["claim"] = {"invocation": "crashed", "expiresAt": "2026-12-01T00:00:00Z", "inFlight": ["gitlab/group/kept/a.md"]}
        checkpoints = Checkpoints({"group/kept": json.dumps(torn).encode(), "group/kept2": state("gitlab/group/kept2/a.md")})
        self.adapter.projects_or_spaces = ("group/kept", "group/kept2")
        self.assertEqual(self.clean(checkpoints), {"status": "done", "unrepaired": 1})

    def test_crash_before_checkpoint_repeats_at_most_one_batch(self):
        keys = [f"gitlab/group/removed/{i}.md" for i in range(3)]
        checkpoints = Checkpoints({"group/removed": state(*keys)})
        checkpoints.fail_write_after = 3  # Claim, mark the batch in flight, then lose the checkpoint write.
        with self.assertRaisesRegex(RuntimeError, "lost write"):
            self.clean(checkpoints, limit=2)
        checkpoints.fail_write_after = None
        # The crashed call's claim is live until 2030: another call deletes nothing and says `more`.
        deletes = list(self.objects.deletes)
        self.assertEqual(self.clean(checkpoints, limit=2, invocation="second"), {"status": "more", "unrepaired": 0})
        self.assertEqual(self.objects.deletes, deletes)
        # After its expiry the claim belongs to a stopped call (spec 9.1.3): repair, then go on.
        later = datetime(2031, 1, 1, tzinfo=timezone.utc)
        self.assertEqual(self.clean(checkpoints, limit=2, invocation="third", now=later), {"status": "done", "unrepaired": 0})
        self.assertEqual(self.objects.deletes.count(keys[0]), 2)  # the lost batch repeats once, in the repair
        self.assertEqual(self.objects.deletes.count(keys[2]), 1)
        self.assertIsNone(checkpoints.read("group/removed")[0])

    def test_an_invalid_claim_or_a_foreign_key_refuses_cleanup_before_deleting(self):
        key = "gitlab/group/removed/a.md"
        raw = json.loads(state(key))
        raw["claim"] = {"invocation": "old", "expiresAt": "2000-01-01T00:00:00Z"}  # no inFlight: malformed
        for body, error in ((json.dumps(raw).encode(), ValueError), (state("gitlab/group/kept/a.md"), CleanupUnsafe)):
            with self.subTest(body=body):
                with self.assertRaises(error):
                    self.clean(Checkpoints({"group/removed": body}))
                self.assertEqual(self.objects.deletes, [])

    def test_time_margin_stops_without_deleting(self):
        checkpoints = Checkpoints({"group/removed": state("gitlab/group/removed/a.md")})
        self.assertEqual(self.clean(checkpoints, should_stop=lambda: True), {"status": "more", "unrepaired": 0})
        self.assertEqual(self.objects.deletes, [])

    def test_cleanup_can_stop_before_a_claimed_configured_scope(self):
        torn = json.loads(state("gitlab/group/kept/a.md"))
        torn["claim"] = {"invocation": "crashed", "expiresAt": "2026-12-01T00:00:00Z", "inFlight": ["gitlab/group/kept/a.md"]}
        checkpoints = Checkpoints({"group/removed": state("gitlab/group/removed/a.md", "gitlab/group/removed/b.md"),
                                   "group/kept": json.dumps(torn).encode()})
        self.assertEqual(self.clean(checkpoints, limit=1), {"status": "more", "unrepaired": 0})
        self.assertIn("claim", json.loads(checkpoints.data["group/kept"][0]))

    def test_time_margin_stops_before_requesting_the_next_scope(self):
        class PagedCheckpoints(Checkpoints):
            def list_projects_or_spaces(self):
                yield "group/kept"
                raise AssertionError("must not fetch the next page")

        calls = iter((False, True))
        self.assertEqual(self.clean(PagedCheckpoints({}), should_stop=lambda: next(calls)), {"status": "more", "unrepaired": 0})

    def test_removed_scope_cursor_is_valid(self):
        key = "gitlab/group/removed/a.md"
        raw = json.loads(state(key))
        raw["cursors"] = {"gitlab/group/removed/": {"sha": "abc"}}
        checkpoints = Checkpoints({"group/removed": json.dumps(raw).encode()})
        self.assertEqual(self.clean(checkpoints), {"status": "done", "unrepaired": 0})
        self.assertNotIn("group/removed", checkpoints.data)

    def test_competing_claim_stops_cleanup_before_any_deletion(self):
        class RacingCheckpoints(Checkpoints):
            def write(self, project_or_space, body, etag):
                raise CheckpointConflict(project_or_space)

        checkpoints = RacingCheckpoints({"group/removed": state("gitlab/group/removed/a.md")})
        with self.assertRaises(CheckpointConflict):
            self.clean(checkpoints)
        self.assertEqual(self.objects.deletes, [])
