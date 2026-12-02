"""Exclusive source ownership (F4): the conditional release.

Without ownership, a manual run overlapping a scheduled run could let an OLDER import finish last and
win: its body and its checkpoint would overwrite the newer ones. Acquisition and handoff
are tested in ``tests/test_scheduled_ownership.py``; this module tests the release, which every writer
sends with the contract's ``release`` condition.
"""
from __future__ import annotations

import unittest
from datetime import datetime, timezone

from common import lock as lock_module
from common.lock import DynamoSourceLock
from tests.support.tables import SOURCE_RECORD, ConditionalCheckFailed, FakeTable, acquire


def _lock(table):
    return DynamoSourceLock(table)


NOW = datetime(2026, 9, 23, 3, 0, 0, tzinfo=timezone.utc)


class TestTheConditionsMatchTheContract(unittest.TestCase):
    def test_the_release_condition_is_the_contract_one(self):
        self.assertEqual(lock_module._RELEASE_CONDITION, SOURCE_RECORD["lock"]["conditions"]["release"])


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
