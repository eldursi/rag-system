"""Design 69 v5.3 sections 5.2, 7 and 8: the ``exportBatch`` action.

1 call exports the scopes of 1 batch. Before any read it refuses a scope outside its bundled
allowlist (D15) and a lock it does not hold (D24); it re-reads the lock before each checkpoint and
stops with ``LockLost`` when the owner changed. Only the batch's scopes are listed: the stored keys
and cursors of the other allowlisted scopes are kept, and the keys of a scope in no allowlist entry
are Tombstoned (ADR-0010). Each scope writes 1 ``RAG_INGEST_SCOPE_DONE`` line. The result holds
only ``index``, ``complete``, ``quarantined`` and ``stale``.
"""
from __future__ import annotations

import email.message
import io
import json
import unittest
import urllib.error

from common import engine
from common.engine import SyncState
from common.retry import RetryPolicy
from confluence_export import content as confluence_content
from gitlab_export.adapter import COMPARE_MAX_PATHS, GitLabAdapter
from gitlab_export.models import Diff, GitLabFile, ProjectHead
from tests.sync_support import confluence, confluence_page, invoke, wiring
from tests.fakes import export_all
from tests.test_engine import Exact, Store
from tests.test_source_record import FakeControlTable

OWNER = "export#run-1"


def held_table(owner=OWNER, source="confluence"):
    table = FakeControlTable()
    table.items[f"lock#{source}"] = {"pk": f"lock#{source}", "leaseOwner": owner,
                                     "leaseExpiresAt": "2999-01-01T00:00:00Z", "acquiredAt": "2026-11-19T03:00:00Z"}
    return table


def export_batch(table, adapter, store, scopes, index=0):
    event = {"action": "exportBatch", "owner": OWNER, "source": "confluence", "index": index, "scopes": scopes}
    return invoke(table, event, wiring(adapter, store), source="confluence")


def pages(space, count, version=1):
    return [confluence_page(space, i, version) for i in range(1, count + 1)]


def state_of(adapter, store) -> SyncState:
    return adapter.decode_state(store.objects[confluence_content.MANIFEST_KEY])


class OwnerChangesAfter(FakeControlTable):
    """The lock read returns the owner for the first ``reads`` reads, then another run's."""

    def __init__(self, reads):
        super().__init__()
        self.left = reads
        self.items = held_table().items

    def get_item(self, Key, ConsistentRead=False):  # noqa: N803
        if Key["pk"] == "lock#confluence":
            self.left -= 1
            if self.left < 0:
                self.items["lock#confluence"]["leaseOwner"] = "ingest#run-2"
        return super().get_item(Key, ConsistentRead)


class TestRefusals(unittest.TestCase):
    def test_another_owner_is_refused_before_any_read_or_write(self):
        adapter, source = confluence({"ENG": pages("ENG", 3)})
        store = Store()
        with self.assertRaises(Exception) as caught:
            export_batch(held_table("ingest#run-2"), adapter, store, ["ENG"])
        self.assertEqual(type(caught.exception).__name__, "LockLost")
        self.assertEqual((store.puts, source.reads), ([], []))

    def test_a_scope_outside_the_allowlist_is_refused(self):
        adapter, source = confluence({"ENG": pages("ENG", 3)})
        store = Store()
        with self.assertRaises(Exception) as caught:
            export_batch(held_table(), adapter, store, ["ENG", "SECRET"])
        self.assertEqual(type(caught.exception).__name__, "ScopeNotAllowed")
        self.assertEqual((store.puts, source.reads), ([], []))

    def test_a_lock_that_changes_at_checkpoint_2_stops_the_batch_with_no_write_after_it(self):
        adapter, source = confluence({"ENG": pages("ENG", 500)})
        store = Store()
        with self.assertRaises(Exception) as caught:
            export_batch(OwnerChangesAfter(reads=2), adapter, store, ["ENG"])  # start, checkpoint 1
        self.assertEqual(type(caught.exception).__name__, "LockLost")
        self.assertEqual(len(state_of(adapter, store).entries), 200)
        self.assertEqual(len(store.puts), 200 * 2 + 1)  # 200 bodies, 200 metadata files, 1 Sync State
        self.assertEqual(len(source.reads), 400)  # read, never written


class TestBatchScopeFilter(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        everything, _ = confluence({"ENG": pages("ENG", 2), "OPS": pages("OPS", 2), "OLD": pages("OLD", 1)})
        export_all(everything, self.store, None)  # a full sync of 3 spaces

    def test_only_the_batch_scopes_are_listed_and_the_others_are_kept(self):
        # OLD left the allowlist; OPS changed but is in another batch.
        adapter, source = confluence({"ENG": pages("ENG", 2), "OPS": pages("OPS", 2, version=2)})
        out = export_batch(held_table(), adapter, self.store, ["ENG"])
        self.assertEqual(out, {"index": 0, "complete": True, "quarantined": 0, "stale": 0})
        self.assertEqual(source.reads, [])  # ENG unchanged; OPS not in this batch
        state = state_of(adapter, self.store)
        self.assertIn("confluence/OPS/", state.cursors)
        self.assertEqual({k.split("/")[1] for k in state.entries}, {"ENG", "OPS"})
        self.assertEqual(len([k for k in self.store.objects if k.startswith("confluence/OPS/")]), 4)  # 2 bodies, 2 metadata files

    def test_a_scope_in_no_allowlist_entry_is_tombstoned(self):
        adapter, _ = confluence({"ENG": pages("ENG", 2), "OPS": pages("OPS", 2)})
        export_batch(held_table(), adapter, self.store, ["OPS"])
        self.assertFalse([k for k in self.store.objects if k.startswith("confluence/OLD/")])

    def test_the_result_counts_only_the_batch_scopes(self):
        adapter, _ = confluence({"ENG": pages("ENG", 2), "OPS": pages("OPS", 2)})
        adapter._source.list_space = _failing_for("OPS", adapter._source.list_space)
        self.assertEqual(export_batch(held_table(), adapter, self.store, ["ENG"])["stale"], 0)
        self.assertEqual(export_batch(held_table(), adapter, self.store, ["ENG", "OPS"], 1)["stale"], 1)


def _failing_for(space, listing):
    from confluence_export.models import SpaceUnreadable

    def list_space(s, space_id):
        if s == space:
            raise SpaceUnreadable("Confluence API 503")
        return listing(s, space_id)
    return list_space


class TestScopeDoneLine(unittest.TestCase):
    def test_each_scope_writes_1_line_with_its_counts(self):
        adapter, _ = confluence({"ENG": pages("ENG", 3), "OPS": pages("OPS", 1)})
        with self.assertLogs("common.engine", "INFO") as logs:
            export_batch(held_table(), adapter, Store(), ["ENG", "OPS"])
        lines = [json.loads(r.split("RAG_INGEST_SCOPE_DONE ", 1)[1]) for r in logs.output if "RAG_INGEST_SCOPE_DONE" in r]
        self.assertEqual([(l["scope"], l["fetched"], l["written"]) for l in lines], [("ENG", 3, 3), ("OPS", 1, 1)])
        for line in lines:
            self.assertEqual(set(line), {"source", "scope", "ms", "calls", "http429", "fetched", "written", "tombstoned"})


class TestResultSize(unittest.TestCase):
    def test_a_batch_result_is_at_most_128_bytes(self):
        from common.protocol import batch_result
        big = 2**31 - 1
        self.assertLessEqual(len(json.dumps(batch_result(big, False, big, big)).encode("utf-8")), 128)


class TestCompareSizeCap(unittest.TestCase):
    """A compare reports paths without blob ids, so a scope resumed after a timeout would fetch
    the same paths again forever. Over the cap, the adapter walks the tree instead (blob ids)."""

    class Source:
        projects = ("team/docs",)

        def __init__(self, changed):
            self.changed = changed
            self.walked = False

        def in_scope(self, path):
            return path.endswith(".md")

        def head(self, project):
            return ProjectHead("main", "new")

        def compare(self, project, a, b):
            return tuple(Diff(f"f{i}.md", f"f{i}.md") for i in range(self.changed))

        def list_tree(self, project, head):
            self.walked = True
            return (GitLabFile(project, "f0.md", "blob-0", "main", "", "new"),)

        def read_file(self, file):
            return None

    def _list(self, changed):
        source = self.Source(changed)
        prior = SyncState(cursors={"gitlab/team/docs/": {"defaultBranch": "main", "sha": "old"}})
        return GitLabAdapter(source).list_changes(prior), source

    def test_a_compare_at_the_cap_is_used(self):
        changes, source = self._list(COMPARE_MAX_PATHS)
        self.assertFalse(source.walked)
        self.assertEqual(len(changes.refs), COMPARE_MAX_PATHS)

    def test_a_compare_over_the_cap_walks_the_tree(self):
        changes, source = self._list(COMPARE_MAX_PATHS + 1)
        self.assertTrue(source.walked)
        self.assertEqual(list(changes.refs), ["gitlab/team/docs/f0.md"])
        self.assertEqual(COMPARE_MAX_PATHS, 500)


class TestRequestPacer(unittest.TestCase):
    """The pacer spaces the starts of source requests at the contract's rate. It decides when a
    request is sent, never whether the run stops (no clock check, D5)."""

    def test_requests_start_at_most_80_a_minute_and_429s_are_counted(self):
        now, slept = [0.0], []

        def sleep(s):
            slept.append(s)
            now[0] += s

        def too_many():
            raise urllib.error.HTTPError("u", 429, "slow down", email.message.Message(), io.BytesIO(b""))

        policy = RetryPolicy(sleep=sleep, jitter=lambda: 0.0, calls_per_minute=80, clock=lambda: now[0])
        policy.call(lambda: "a")
        policy.call(lambda: "b")
        with self.assertRaises(urllib.error.HTTPError):
            policy.call(too_many)
        self.assertEqual(policy.calls, 6)  # 2, then 1 request tried 4 times
        self.assertEqual(policy.http429, 4)
        self.assertAlmostEqual(slept[0], 0.75)
        self.assertAlmostEqual(now[0], 5 * 0.75)  # the backoff waits (0 with no jitter) do not add

    def test_an_exporter_batch_gets_a_paced_policy_at_the_contract_rate(self):
        adapter, _ = confluence({"ENG": pages("ENG", 1)})
        build = wiring(adapter, Store())
        invoke(held_table(), {"action": "exportBatch", "owner": OWNER, "source": "confluence", "index": 0,
                              "scopes": ["ENG"]}, build, source="confluence")
        self.assertAlmostEqual(build.retry.interval_seconds, 60 / 300)


if __name__ == "__main__":
    unittest.main()
