"""The ``exportBatch`` action.

1 call exports the scopes of 1 batch. Before any read it refuses a scope outside its bundled
allowlist and a lock it does not hold; it re-reads the lock before each checkpoint and stops with
``LockLost`` when the owner changed. Only the batch's scopes are listed: the stored keys and
cursors of the other allowlisted scopes are kept, and the keys of a scope in no allowlist entry
are marked removed (ADR-0010). Each scope writes 1 ``RAG_INGEST_SCOPE_DONE`` line. The result holds
only ``index``, ``complete``, ``heldBack`` and ``stale``.
"""
from __future__ import annotations

import json
import unittest

from common.engine import CHECKPOINT_EVERY_DOCUMENTS
from common.protocol import batch_result
from confluence_export.adapter import ConfluenceAdapter
from tests.support.runs import export_all, invoke, wiring
from tests.support.sources import FakeConfluence, confluence_page
from tests.support.stores import Store, stored_state
from tests.support.tables import held_table

OWNER = "export#run-1"


def export_batch(table, adapter, store, scopes, index=0):
    event = {"action": "exportBatch", "owner": OWNER, "source": "confluence", "index": index, "scopes": scopes}
    return invoke(table, event, wiring(adapter, store), source="confluence")


def confluence(pages):
    source = FakeConfluence(pages)
    return ConfluenceAdapter(source), source


def pages(space, count, version=1):
    return [confluence_page(i, space, version) for i in range(1, count + 1)]


class OwnerChangesAfter:
    """A held confluence lock whose read returns this run's owner for the first ``reads`` reads,
    then another run's."""

    def __init__(self, reads):
        self.table = held_table(OWNER, "confluence")
        self.left = reads
        self.get_item_of = self.table.get_item
        self.table.get_item = self.get_item

    def get_item(self, Key, ConsistentRead=False):  # noqa: N803
        if Key["pk"] == "lock#confluence":
            self.left -= 1
            if self.left < 0:
                self.table.items["lock#confluence"]["lockOwner"] = "ingest#run-2"
        return self.get_item_of(Key, ConsistentRead)


class TestRefusals(unittest.TestCase):
    def test_another_owner_is_refused_before_any_read_or_write(self):
        adapter, source = confluence({"ENG": pages("ENG", 3)})
        store = Store()
        with self.assertRaises(Exception) as caught:
            export_batch(held_table("ingest#run-2", "confluence"), adapter, store, ["ENG"])
        self.assertEqual(type(caught.exception).__name__, "LockLost")
        self.assertEqual((store.puts, source.reads), ([], []))

    def test_a_scope_outside_the_allowlist_is_refused(self):
        adapter, source = confluence({"ENG": pages("ENG", 3)})
        store = Store()
        with self.assertRaises(Exception) as caught:
            export_batch(held_table(OWNER, "confluence"), adapter, store, ["ENG", "SECRET"])
        self.assertEqual(type(caught.exception).__name__, "ScopeNotAllowed")
        self.assertEqual((store.puts, source.reads), ([], []))

    def test_a_lock_that_changes_at_checkpoint_2_stops_the_batch_with_no_write_after_it(self):
        saved = CHECKPOINT_EVERY_DOCUMENTS
        adapter, source = confluence({"ENG": pages("ENG", 2 * saved + 100)})
        store = Store()
        with self.assertRaises(Exception) as caught:
            export_batch(OwnerChangesAfter(reads=2).table, adapter, store, ["ENG"])  # start, checkpoint 1
        self.assertEqual(type(caught.exception).__name__, "LockLost")
        self.assertEqual(len(stored_state(store, adapter).entries), saved)
        self.assertEqual(len(store.puts), saved * 2 + 1)  # bodies, metadata files, 1 sync state
        self.assertEqual(len(source.reads), saved * 2)  # the second chunk is read, never written


class TestBatchScopeFilter(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        everything, _ = confluence({"ENG": pages("ENG", 2), "OPS": pages("OPS", 2), "OLD": pages("OLD", 1)})
        export_all(everything, self.store, None)  # a full sync of 3 spaces

    def test_only_the_batch_scopes_are_listed_and_the_others_are_kept(self):
        # OLD left the allowlist; OPS changed but is in another batch.
        adapter, source = confluence({"ENG": pages("ENG", 2), "OPS": pages("OPS", 2, version=2)})
        out = export_batch(held_table(OWNER, "confluence"), adapter, self.store, ["ENG"])
        self.assertEqual(out, {"index": 0, "complete": True, "heldBack": 0, "stale": 0, "killed": False})
        self.assertEqual(source.reads, [])  # ENG unchanged; OPS not in this batch
        state = stored_state(self.store, adapter)
        self.assertIn("confluence/OPS/", state.cursors)
        self.assertEqual({k.split("/")[1] for k in state.entries}, {"ENG", "OPS"})
        self.assertEqual(len([k for k in self.store.objects if k.startswith("confluence/OPS/")]), 4)  # 2 bodies, 2 metadata files

    def test_a_scope_in_no_allowlist_entry_is_marked_removed(self):
        adapter, _ = confluence({"ENG": pages("ENG", 2), "OPS": pages("OPS", 2)})
        export_batch(held_table(OWNER, "confluence"), adapter, self.store, ["OPS"])
        self.assertFalse([k for k in self.store.objects if k.startswith("confluence/OLD/")])

    def test_the_result_counts_only_the_batch_scopes(self):
        adapter, source = confluence({"ENG": pages("ENG", 2), "OPS": pages("OPS", 2)})
        source.failing = {"OPS"}
        self.assertEqual(export_batch(held_table(OWNER, "confluence"), adapter, self.store, ["ENG"])["stale"], 0)
        self.assertEqual(export_batch(held_table(OWNER, "confluence"), adapter, self.store, ["ENG", "OPS"], 1)["stale"], 1)


class TestScopeDoneLine(unittest.TestCase):
    def test_each_scope_writes_1_line_with_its_counts(self):
        adapter, _ = confluence({"ENG": pages("ENG", 3), "OPS": pages("OPS", 1)})
        with self.assertLogs("common.engine", "INFO") as logs:
            export_batch(held_table(OWNER, "confluence"), adapter, Store(), ["ENG", "OPS"])
        lines = [json.loads(r.split("RAG_INGEST_SCOPE_DONE ", 1)[1]) for r in logs.output if "RAG_INGEST_SCOPE_DONE" in r]
        self.assertEqual([(l["scope"], l["fetched"], l["written"]) for l in lines], [("ENG", 3, 3), ("OPS", 1, 1)])
        for line in lines:
            self.assertEqual(set(line), {"source", "scope", "ms", "calls", "http429", "fetched", "written", "marked_removed"})


class TestResult(unittest.TestCase):
    def test_a_batch_result_is_at_most_128_bytes(self):
        big = 2**31 - 1
        self.assertLessEqual(len(json.dumps(batch_result(big, False, big, big)).encode("utf-8")), 128)

    def test_an_exporter_batch_gets_a_paced_policy_at_the_contract_rate(self):
        adapter, _ = confluence({"ENG": pages("ENG", 1)})
        build = wiring(adapter, Store())
        invoke(held_table(OWNER, "confluence"), {"action": "exportBatch", "owner": OWNER, "source": "confluence",
                                                 "index": 0, "scopes": ["ENG"]}, build, source="confluence")
        self.assertAlmostEqual(build.retry.interval_seconds, 60 / 300)
