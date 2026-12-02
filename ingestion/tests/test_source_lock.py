"""Exclusive source ownership (F4), taken BEFORE any export write.

Without it, a manual run overlapping a scheduled run could let an OLDER export finish last and
win: its stale body, its exact row and its sync state would overwrite the newer ones. ExportSource
takes the lock natively before its first batch, with the acquire condition in
``contracts/source-record.contract.json``; ``acquire`` in ``tests/support/tables.py`` sends that exact
condition, so these tests check the contract's rules. The lock is held through indexing so the last
complete sync cannot be recorded by a run that no longer owns the source.

An expired lock remains owned: expiry cannot prove a Bedrock job has stopped.
"""
from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

from common import lock as lock_module
from common.lock import DynamoSourceLock
from tests.support.tables import SOURCE_RECORD, ConditionalCheckFailed, FakeControlTable, FakeTable, acquire


def _lock(table, seconds=14400):
    return DynamoSourceLock(table, lock_seconds=seconds)


NOW = datetime(2026, 9, 23, 3, 0, 0, tzinfo=timezone.utc)


class TestTheConditionsMatchTheContract(unittest.TestCase):
    def test_the_release_condition_is_the_contract_one(self):
        self.assertEqual(lock_module._RELEASE_CONDITION, SOURCE_RECORD["lock"]["conditions"]["release"])


class TestAcquire(unittest.TestCase):
    """ExportSource's native acquire, with the contract's condition."""

    def test_expired_ingestion_owner_still_blocks_another_export(self):
        table = FakeTable()
        acquire(table, "gitlab", "ingest#run-1", now=NOW, seconds=3600)
        with self.assertRaises(ConditionalCheckFailed):
            acquire(table, "gitlab", "export#run-2", now=NOW + timedelta(hours=2))
        self.assertEqual(table.item["lockOwner"], "ingest#run-1")

    def test_acquires_an_unheld_source(self):
        table = FakeTable()
        acquire(table, "gitlab", "nightly-1", now=NOW)
        self.assertEqual(table.item["lockOwner"], "nightly-1")
        self.assertEqual(table.item["pk"], "lock#gitlab")

    def test_expiry_outlives_the_writer_so_a_live_owner_is_never_displaced(self):
        table = FakeTable()
        acquire(table, "gitlab", "nightly-1", now=NOW, seconds=14400)
        self.assertEqual(table.item["lockExpiresAt"], "2026-09-23T07:00:00Z")

    def test_a_second_execution_cannot_take_a_live_lock(self):
        table = FakeTable()
        acquire(table, "gitlab", "nightly-1", now=NOW)
        with self.assertRaises(ConditionalCheckFailed):
            acquire(table, "gitlab", "manual-2", now=NOW + timedelta(minutes=5))
        self.assertEqual(table.item["lockOwner"], "nightly-1")  # incumbent keeps ownership

    def test_an_expired_export_lock_is_not_reclaimed(self):
        table = FakeTable()
        acquire(table, "gitlab", "dead-1", now=NOW, seconds=3600)
        with self.assertRaises(ConditionalCheckFailed):
            acquire(table, "gitlab", "manual-2", now=NOW + timedelta(hours=2), seconds=3600)
        self.assertEqual(table.item["lockOwner"], "dead-1")

    def test_a_retry_by_the_same_owner_keeps_its_live_lock(self):
        # The owner is the execution name, which only 1 execution has, so a retried native acquire
        # by the same execution is safe.
        table = FakeTable()
        acquire(table, "gitlab", "export#run-1", now=NOW)
        acquire(table, "gitlab", "export#run-1", now=NOW + timedelta(minutes=1))
        self.assertEqual(table.item["lockOwner"], "export#run-1")
        self.assertEqual(table.item["acquiredAt"], "2026-09-23T03:01:00Z")

    def test_an_old_item_without_a_lock_owner_remains_locked(self):
        # A legacy owner could still be operating; missing the current owner field proves nothing.
        table = FakeTable({"pk": "lock#gitlab", "leaseOwner": "export#old",
                           "leaseExpiresAt": "2999-01-01T00:00:00Z", "acquiredAt": "2026-11-19T03:00:00Z"})
        with self.assertRaises(ConditionalCheckFailed):
            acquire(table, "gitlab", "export#run-1", now=NOW)
        self.assertEqual(table.item["leaseOwner"], "export#old")

    def test_sources_are_locked_independently(self):
        table = FakeControlTable()
        acquire(table, "gitlab", "nightly-1", now=NOW)
        acquire(table, "confluence", "manual-2", now=NOW)  # does not raise
        self.assertEqual({pk: i["lockOwner"] for pk, i in table.items.items()},
                         {"lock#gitlab": "nightly-1", "lock#confluence": "manual-2"})


class TestRelease(unittest.TestCase):
    def test_release_clears_the_lock(self):
        table = FakeTable()
        lock = _lock(table)
        acquire(table, "gitlab", "nightly-1", now=NOW)
        lock.release("gitlab", owner="nightly-1")
        self.assertIsNone(table.item)

    def test_release_is_conditional_on_still_owning_the_lock(self):
        # Without the ownership condition an expired run would strip the lock from whoever took
        # over, which is worse than the leak it was trying to avoid. Asserting the expression is
        # sent - not just that the row vanished - is what makes this test able to fail.
        table = FakeTable()
        lock = _lock(table)
        acquire(table, "gitlab", "nightly-1", now=NOW)
        lock.release("gitlab", owner="nightly-1")
        self.assertIn("lockOwner = :me", table.conditions)

    def test_release_cannot_take_a_lock_that_has_changed_hands(self):
        # A run whose lock expired must not delete the new owner's lock.
        table = FakeTable()
        acquire(table, "gitlab", "live-2", now=NOW)
        _lock(table).release("gitlab", owner="dead-1")  # no raise
        self.assertIsNotNone(table.item)
        self.assertEqual(table.item["lockOwner"], "live-2")
        self.assertEqual(table.deletes, [])

    def test_releasing_a_lock_owned_by_someone_else_is_not_an_error(self):
        # The owner may have already expired and been displaced; losing that race is not a failure,
        # and must never take the new owner's lock away.
        table = FakeTable()
        lock = _lock(table)
        acquire(table, "gitlab", "nightly-1", now=NOW)

        def boom(Key, ConditionExpression=None, **kwargs):  # noqa: N803
            raise ConditionalCheckFailed()

        table.delete_item = boom
        lock.release("gitlab", owner="nightly-1")  # mapped to a no-op, not re-raised
