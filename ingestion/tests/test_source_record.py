"""The shared ingestion engine is the only writer of the source record.

The source record is the lock (``lock#<source>``) and the Last complete sync (``source#<source>``)
on the control table. The engine takes the lock at export start; the sync workflow then invokes
the engine again to COMMIT (one transaction: put the last complete sync, delete the lock on the condition
that this run still owns it) or to RELEASE (delete the lock only if still owned). The item shape
is pinned by ``contracts/source-record.contract.json``, which the TypeScript reader also tests.
"""
from __future__ import annotations

import json
import unittest
from datetime import datetime, timezone
from unittest import mock

from common.engine import PermanentDocumentError
from common.protocol import SourceBusy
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
from tests.support.tables import Cancelled, FakeControlTable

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
    lock = DynamoSourceLock(table, lock_seconds=14400)
    lock.acquire("gitlab", owner=owner, now=NOW)
    return lock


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
    """Last complete sync rules, driven from a real ``export_batch`` summary with in-memory fakes."""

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


class TestWorkflowEntryPoints(unittest.TestCase):
    """``run_export`` with ``action`` set is the commit or release step the workflow invokes. It
    never builds the source wiring, so it cannot export."""

    def test_the_exporter_cannot_commit(self):
        # ADR-0022: only sync_ingest commits; the exporter settles an export by releasing.
        table = FakeControlTable()
        _locked(table, "exec-1")
        with self.assertRaisesRegex(ValueError, "unknown action"):
            invoke(table, {"action": "commit", "owner": "exec-1", "source": "gitlab", "export": {}, "jobId": "job-1"})
        self.assertNotIn("source#gitlab", table.items)

    def test_summarise_releases_the_lock_when_nothing_will_be_ingested(self):
        killed = {"index": 0, "complete": False, "heldBack": 0, "stale": 0, "killed": True}
        for batches, released in (([killed], True), ([], True), ([{**killed, "complete": True, "killed": False}], False)):
            table = FakeControlTable()
            _locked(table, "export#run-1")
            invoke(table, {"action": "summarise", "owner": "export#run-1", "source": "gitlab",
                           "startedAt": "2026-11-19T03:00:04Z", "batches": batches})
            self.assertEqual("lock#gitlab" not in table.items, released, batches)

    def test_release_deletes_the_lock_only_for_its_owner(self):
        table = FakeControlTable()
        _locked(table, "exec-1")
        invoke(table, {"action": "release", "owner": "exec-2", "source": "gitlab"})
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], "exec-1")
        invoke(table, {"action": "release", "owner": "exec-1", "source": "gitlab"})
        self.assertNotIn("lock#gitlab", table.items)

    def test_an_entry_point_without_an_owner_is_refused(self):
        table = FakeControlTable()
        with self.assertRaises(ValueError):
            invoke(table, {"action": "release", "source": "gitlab"})


class TestLocks(unittest.TestCase):
    """1 lock item per source, 2 owner kinds (``export#<run>``, ``ingest#<run>``). ``acquire`` adds
    a hold or reports who holds it; a retried acquire by the same owner succeeds (reserved
    concurrency 1 means it cannot run beside the first call)."""

    def _acquire(self, table, owner, plan=False, source="gitlab"):
        return invoke(table, {"action": "acquire", "owner": owner, "source": source, "plan": plan})

    def test_a_fresh_source_is_acquired_and_the_item_keeps_its_4_fields(self):
        table = FakeControlTable()
        self.assertEqual(self._acquire(table, "export#run-1"), {"acquired": True})
        self.assertEqual(set(table.items["lock#gitlab"]), set(CONTRACT["lock"]["attributes"]))
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], "export#run-1")

    def test_a_retried_acquire_by_the_same_owner_succeeds(self):
        table = FakeControlTable()
        self._acquire(table, "ingest#run-1")
        self.assertEqual(self._acquire(table, "ingest#run-1"), {"acquired": True})

    def test_export_and_ingest_owners_exclude_each_other(self):
        for holder, other in (("export#run-1", "ingest#run-1"), ("ingest#run-1", "export#run-2"),
                              ("export#run-1", "export#run-2"), ("ingest#run-1", "ingest#run-2")):
            table = FakeControlTable()
            self._acquire(table, holder)
            with self.assertLogs("common.protocol", "INFO") as logs, self.assertRaises(SourceBusy):
                self._acquire(table, other)
            self.assertEqual(table.items["lock#gitlab"]["lockOwner"], holder)
            line = next(r for r in logs.output if "RAG_SYNC_SOURCE_SKIPPED" in r)
            self.assertEqual(json.loads(line.split("RAG_SYNC_SOURCE_SKIPPED ", 1)[1])["heldBy"], holder)

    def test_a_lock_item_with_the_old_field_names_stops_the_run_with_a_clear_message(self):
        # An older release wrote `leaseOwner` and `leaseExpiresAt`. The new conditions cannot take
        # or release that item, so the run must fail loudly, not skip the source for ever.
        table = FakeControlTable()
        table.items["lock#gitlab"] = {"pk": "lock#gitlab", "leaseOwner": "export#old",
                                      "leaseExpiresAt": "2999-01-01T00:00:00Z", "acquiredAt": "2026-11-19T03:00:00Z"}
        with self.assertRaisesRegex(ValueError, "old field names.*delete that item"):
            self._acquire(table, "export#run-1")
        self.assertEqual(table.items["lock#gitlab"]["leaseOwner"], "export#old")

    def test_an_expired_hold_is_taken_over(self):
        table = FakeControlTable()
        table.items["lock#gitlab"] = {"pk": "lock#gitlab", "lockOwner": "export#old",
                                      "lockExpiresAt": "2000-01-01T00:00:00Z", "acquiredAt": "1999-12-31T00:00:00Z"}
        self.assertEqual(self._acquire(table, "export#run-1"), {"acquired": True})
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], "export#run-1")

    def test_release_by_another_owner_does_nothing(self):
        table = FakeControlTable()
        self._acquire(table, "export#run-1")
        out = invoke(table, {"action": "release", "owner": "ingest#run-1", "source": "gitlab"})
        self.assertEqual(out, {"released": True})
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], "export#run-1")

    def test_commit_by_the_ingest_owner_writes_the_last_complete_sync_and_removes_the_lock_in_1_transaction(self):
        table = FakeControlTable()
        self._acquire(table, "ingest#run-1")
        export = {"exportComplete": True, "snapshotCapturedAt": "2026-11-19T03:00:04.123000Z", "heldBack": 0, "stale": 0}
        item = DynamoSourceLock(table, lock_seconds=0).commit("gitlab", "ingest#run-1", export, "job-1")
        self.assertFalse(item["partial"])
        self.assertEqual(table.transactions, 1)
        self.assertEqual(table.items["source#gitlab"]["snapshotCapturedAt"], "2026-11-19T03:00:04.123000Z")
        self.assertNotIn("lock#gitlab", table.items)

    def test_every_action_refuses_another_source(self):
        for action in ("acquire", "exportBatch", "summarise", "release"):
            table = FakeControlTable()
            with self.assertRaisesRegex(ValueError, "SOURCE_NAME"):
                invoke(table, {"action": action, "owner": "export#run-1", "source": "confluence"})
            self.assertEqual(table.items, {})

    def test_release_without_a_source_is_refused(self):
        for event in ({"action": "release", "owner": "ingest#run-1"},):
            table = FakeControlTable()
            _locked(table, "ingest#run-1")
            with self.assertRaisesRegex(ValueError, "SOURCE_NAME"):
                invoke(table, event)
            self.assertEqual(table.items["lock#gitlab"]["lockOwner"], "ingest#run-1")

    def test_acquire_without_a_lock_duration_is_refused(self):
        # SOURCE_LOCK_SECONDS has no default: a lock shorter than the machine timeout would let an
        # expired lock hide a live holder.
        table = FakeControlTable()
        with mock.patch.dict(ENV, {"SOURCE_LOCK_SECONDS": ""}):
            with self.assertRaisesRegex(ValueError, "SOURCE_LOCK_SECONDS"):
                invoke(table, {"action": "acquire", "owner": "export#run-1", "source": "gitlab", "plan": False})
        self.assertEqual(table.items, {})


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
