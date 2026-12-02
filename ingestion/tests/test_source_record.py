"""The shared ingestion engine is the only writer of the source record.

The source record is the lock (``lock#<source>``) and the Last complete sync (``source#<source>``)
on the control table. ExportSource takes the lock natively at export start (the contract's acquire
condition); IngestSource then uses ``common.lock`` to COMMIT (one transaction: put the last complete sync,
delete the lock on the condition that this run still owns it) or to RELEASE (delete the lock only if still owned). The item shape
is pinned by ``contracts/source-record.contract.json``, which the TypeScript reader also tests.
"""
from __future__ import annotations

import json
import unittest
from datetime import datetime, timezone
from unittest import mock

from common.engine import PermanentDocumentError
from common.lock import (
    LOCK_PK_PREFIX,
    LAST_COMPLETE_SYNC_PK_PREFIX,
    DynamoSourceLock,
    CommitSuperseded,
    LockLost,
    SourceLocked,
    last_complete_sync_item,
)
from tests.support.runs import CONTRACTS, ENV, export_all, export_summary, invoke
from tests.support.sources import FakeAdapter
from tests.support.stores import Exact, Store
from tests.support.tables import Cancelled, ConditionalCheckFailed, FakeControlTable, acquire

CONTRACT = json.loads((CONTRACTS / "source-record.contract.json").read_text("utf-8"))
NOW = datetime(2026, 11, 18, 3, 0, 0, tzinfo=timezone.utc)
LATER = datetime(2026, 11, 18, 3, 40, 0, tzinfo=timezone.utc)


class HoldingBackAdapter(FakeAdapter):
    """``FakeAdapter`` whose ``broken`` keys fail permanently (held_back, run still complete)."""

    def __init__(self, docs, broken=()):
        super().__init__(docs)
        self.broken = set(broken)

    def fetch(self, ref):
        if ref in self.broken:
            raise PermanentDocumentError("not UTF-8", "team/repo", ref)
        return super().fetch(ref)


def _export(adapter, store) -> dict:
    result = export_all(adapter, store, Exact())
    return export_summary(result)


def _locked(table, owner="exec-1"):
    acquire(table, "gitlab", owner, now=NOW)
    return DynamoSourceLock(table, lock_seconds=14400)


class TestContract(unittest.TestCase):
    """The Python writer against ``contracts/source-record.contract.json``."""

    def test_the_last_complete_sync_item_matches_the_contract_example(self):
        example = CONTRACT["lastCompleteSync"]["example"]
        commit = example["commit"]
        item = last_complete_sync_item(commit["source"], commit["export"], commit["jobId"], commit["indexedAt"])
        self.assertEqual(item, example["item"])
        self.assertEqual(sorted(item), sorted(CONTRACT["lastCompleteSync"]["attributes"]))

    def test_the_lock_item_matches_the_contract(self):
        table = FakeControlTable()
        _locked(table)
        self.assertEqual(sorted(table.items["lock#gitlab"]), sorted(CONTRACT["lock"]["attributes"]))

    def test_key_prefixes_match_the_contract(self):
        self.assertEqual(LOCK_PK_PREFIX, CONTRACT["lock"]["pkPrefix"])
        self.assertEqual(LAST_COMPLETE_SYNC_PK_PREFIX, CONTRACT["lastCompleteSync"]["pkPrefix"])
        self.assertEqual(CONTRACT["partitionKey"], "pk")


class TestCommitThroughTheEngine(unittest.TestCase):
    """Last complete sync rules, driven from a real ``export_scope`` (``tests/support/runs.export_all``) summary with in-memory fakes."""

    def test_a_held_back_document_sets_partial_and_the_next_clean_commit_clears_it(self):
        table, store = FakeControlTable(), Store()
        docs = {"x/a.md": "A", "x/b.md": "B"}

        lock = _locked(table, "exec-1")
        lock.commit("gitlab", "exec-1", _export(HoldingBackAdapter(docs, broken={"x/b.md"}), store), "job-1", now=LATER)
        self.assertIs(table.items["source#gitlab"]["partial"], True)
        self.assertNotIn("lock#gitlab", table.items)  # the same transaction released the lock

        # The adapter's state format drops the held-back record, so the fixed document is read again.
        lock = _locked(table, "exec-2")
        lock.commit("gitlab", "exec-2", _export(HoldingBackAdapter(docs), store), "job-2", now=LATER)
        record = table.items["source#gitlab"]
        self.assertIs(record["partial"], False)
        self.assertEqual(record["jobId"], "job-2")
        self.assertEqual(record["snapshotCapturedAt"], "2026-11-18T03:00:00Z")
        self.assertEqual(record["indexedAt"], "2026-11-18T03:40:00Z")

    def test_an_incomplete_export_is_never_committed(self):
        table, store = FakeControlTable(), Store()
        adapter = FakeAdapter({"x/a.md": "A", "x/b.md": "B"}, unreadable={"x/b.md"})
        lock = _locked(table)
        with self.assertRaises(ValueError):
            lock.commit("gitlab", "exec-1", _export(adapter, store), "job-1", now=LATER)
        self.assertNotIn("source#gitlab", table.items)
        self.assertEqual(table.transactions, 0)
        self.assertIn("lock#gitlab", table.items)  # left for the release step

    def test_commit_is_one_transaction_with_no_second_action_on_the_lock(self):
        table = FakeControlTable()
        lock = _locked(table)
        lock.commit("gitlab", "exec-1", _export(FakeAdapter({"x/a.md": "A"}), Store()), "job-1", now=LATER)
        self.assertEqual(table.transactions, 1)


class TestCommitRefusesAnotherOwner(unittest.TestCase):
    def test_a_lock_owned_by_another_run_refuses_and_writes_nothing(self):
        table = FakeControlTable()
        table.items["lock#gitlab"] = {"pk": "lock#gitlab", "lockOwner": "exec-2", "lockExpiresAt": "x", "acquiredAt": "x"}
        lock = DynamoSourceLock(table, lock_seconds=14400)
        with self.assertRaises(LockLost):
            lock.commit("gitlab", "exec-1", _export(FakeAdapter({"x/a.md": "A"}), Store()), "job-1", now=LATER)
        self.assertNotIn("source#gitlab", table.items)
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], "exec-2")

    def test_a_lock_that_is_gone_refuses(self):
        table = FakeControlTable()
        lock = DynamoSourceLock(table, lock_seconds=14400)
        with self.assertRaises(LockLost):
            lock.commit("gitlab", "exec-1", _export(FakeAdapter({"x/a.md": "A"}), Store()), "job-1", now=LATER)
        self.assertEqual(table.items, {})

    def test_a_retried_commit_that_already_landed_succeeds_without_writing(self):
        # A Step Functions retry of the commit task finds its own last complete sync and no lock.
        table = FakeControlTable()
        lock = _locked(table)
        export = _export(FakeAdapter({"x/a.md": "A"}), Store())
        lock.commit("gitlab", "exec-1", export, "job-1", now=LATER)
        before = dict(table.items)
        lock.commit("gitlab", "exec-1", export, "job-1", now=LATER)
        self.assertEqual(table.items, before)

    def test_a_delayed_retry_after_another_run_took_the_lock_is_refused(self):
        # The old run's commit landed, a new run took the lock, then the old
        # run's retry arrives. Its own job id is on the last complete sync, but it no longer owns the source.
        table = FakeControlTable()
        export = _export(FakeAdapter({"x/a.md": "A"}), Store())
        _locked(table, "old").commit("gitlab", "old", export, "job-old", now=LATER)
        _locked(table, "new")
        before = dict(table.items)
        with self.assertRaises(LockLost):
            DynamoSourceLock(table, lock_seconds=14400).commit("gitlab", "old", export, "job-old", now=LATER)
        self.assertEqual(table.items, before)
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], "new")

    def test_an_older_export_never_replaces_a_newer_last_complete_sync(self):
        # A replayed old completion record (ADR-0022): its run owns the lock again, but a newer
        # export is already recorded. Nothing is written and the lock stays for the workflow to release.
        table = FakeControlTable()
        export = _export(FakeAdapter({"x/a.md": "A"}), Store())
        newer = {**export, "snapshotCapturedAt": "2026-11-19T03:00:00Z"}
        older = {**export, "snapshotCapturedAt": "2026-11-18T03:00:00Z"}
        _locked(table, "new").commit("gitlab", "new", newer, "job-new", now=LATER)
        _locked(table, "old")
        with self.assertRaises(CommitSuperseded):
            DynamoSourceLock(table, lock_seconds=14400).commit("gitlab", "old", older, "job-old", now=LATER)
        self.assertEqual(table.items["source#gitlab"]["jobId"], "job-new")
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], "old")

    def test_a_cancellation_for_another_reason_is_not_read_as_a_lost_lock(self):
        table = FakeControlTable()
        lock = _locked(table)

        def conflict(TransactItems):  # noqa: N803
            raise Cancelled(["TransactionConflict", "None"])

        table.meta.client.transact_write_items = conflict
        with self.assertRaises(Cancelled):
            lock.commit("gitlab", "exec-1", _export(FakeAdapter({"x/a.md": "A"}), Store()), "job-1", now=LATER)


class TestLocks(unittest.TestCase):
    """1 lock item per source, 2 owner kinds (``export#<run>``, ``ingest#<run>``). The native acquire
    (the contract's condition) refuses a live lock of any other owner."""

    def test_export_and_ingest_owners_exclude_each_other(self):
        for holder, other in (("export#run-1", "ingest#run-1"), ("ingest#run-1", "export#run-2"),
                              ("export#run-1", "export#run-2"), ("ingest#run-1", "ingest#run-2")):
            table = FakeControlTable()
            acquire(table, "gitlab", holder, now=NOW)
            with self.assertRaises(ConditionalCheckFailed):
                acquire(table, "gitlab", other, now=NOW)
            self.assertEqual(table.items["lock#gitlab"]["lockOwner"], holder)

    def test_commit_by_the_ingest_owner_writes_the_last_complete_sync_and_removes_the_lock_in_1_transaction(self):
        table = FakeControlTable()
        acquire(table, "gitlab", "ingest#run-1")
        export = {"exportComplete": True, "snapshotCapturedAt": "2026-11-19T03:00:04.123000Z", "heldBack": 0, "stale": 0}
        item = DynamoSourceLock(table, lock_seconds=0).commit("gitlab", "ingest#run-1", export, "job-1")
        self.assertFalse(item["partial"])
        self.assertEqual(table.transactions, 1)
        self.assertEqual(table.items["source#gitlab"]["snapshotCapturedAt"], "2026-11-19T03:00:04.123000Z")
        self.assertNotIn("lock#gitlab", table.items)


class TestTakeover(unittest.TestCase):
    """IngestSource takes the export's lock over as ``ingest#<run>`` (ADR-0022, review finding 4)."""

    EXPORT, INGEST = "export#run-1", "ingest#gitlab-run-1"

    def _held(self, owner, expires="2999-01-01T00:00:00Z"):
        table = FakeControlTable()
        table.items["lock#gitlab"] = {"pk": "lock#gitlab", "lockOwner": owner, "lockExpiresAt": expires, "acquiredAt": "x"}
        return table, DynamoSourceLock(table, lock_seconds=14400)

    def test_the_export_owner_hands_over_and_the_expiry_is_renewed(self):
        table, lock = self._held(self.EXPORT, expires="2026-11-18T04:00:00Z")
        lock.take_over("gitlab", self.EXPORT, self.INGEST, now=NOW)
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], self.INGEST)
        self.assertEqual(table.items["lock#gitlab"]["lockExpiresAt"], "2026-11-18T07:00:00Z")

    def test_a_retry_after_a_lost_response_succeeds(self):
        table, lock = self._held(self.EXPORT)
        lock.take_over("gitlab", self.EXPORT, self.INGEST, now=NOW)
        lock.take_over("gitlab", self.EXPORT, self.INGEST, now=NOW)
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], self.INGEST)

    def test_a_second_run_for_the_same_export_is_refused_while_the_first_holds_it(self):
        table, lock = self._held(self.INGEST)
        with self.assertRaises(SourceLocked):
            lock.take_over("gitlab", self.EXPORT, "ingest#replay-1", now=NOW)
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], self.INGEST)

    def test_a_newer_export_keeps_its_lock(self):
        table, lock = self._held("export#run-2")
        with self.assertRaises(SourceLocked):
            lock.take_over("gitlab", self.EXPORT, self.INGEST, now=NOW)

    def test_a_request_whose_export_no_longer_holds_the_lock_is_refused(self):
        # Review 2026-12-02: a late request must not pair an old export record with newer S3 content.
        # After a release or an expiry, recovery is a new export, not this request.
        for table, lock in ((FakeControlTable(), None), self._held(self.INGEST, expires="2026-11-18T02:00:00Z")):
            lock = lock or DynamoSourceLock(table, lock_seconds=14400)
            with self.assertRaises(SourceLocked):
                lock.take_over("gitlab", self.EXPORT, "ingest#replay-1", now=NOW)

    def test_the_export_owner_still_hands_over_after_its_expiry_if_nobody_took_it(self):
        table, lock = self._held(self.EXPORT, expires="2026-11-18T02:00:00Z")
        lock.take_over("gitlab", self.EXPORT, self.INGEST, now=NOW)
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], self.INGEST)
