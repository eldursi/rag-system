"""Exclusive source ownership (F4), taken BEFORE any export write.

Without it, a manual run overlapping a scheduled run could let an OLDER export finish last and
win: its stale body, its exact row and its sync state would overwrite the newer ones. The exporter
takes the lease as its first action, so there is no gap between "ownership proven" and "writing
starts", and it is held through indexing so the watermark cannot be recorded by a run that no
longer owns the source.

Safety of expiry is by construction, not by hope: the lease outlives the exporter's own Lambda
timeout, so an expired lease proves the writer is gone rather than merely quiet. That relationship
is asserted in infra (tests/fitness/sync-cadence.fitness.test.ts: `SOURCE_LOCK` outlives every
machine timeout plus 1 exporter call), and the lease logic itself is here.
"""
from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

from common.lease import SourceLocked, DynamoSourceLease
from tests.support.tables import ConditionalCheckFailed, FakeControlTable, FakeTable


def _lease(table, seconds=14400):
    return DynamoSourceLease(table, lease_seconds=seconds)


NOW = datetime(2026, 9, 23, 3, 0, 0, tzinfo=timezone.utc)


class TestAcquire(unittest.TestCase):
    def test_acquires_an_unheld_source(self):
        table = FakeTable()
        _lease(table).acquire("gitlab", owner="nightly-1", now=NOW)
        self.assertEqual(table.item["leaseOwner"], "nightly-1")
        self.assertEqual(table.item["pk"], "lock#gitlab")

    def test_expiry_outlives_the_writer_so_a_live_owner_is_never_displaced(self):
        table = FakeTable()
        _lease(table, seconds=14400).acquire("gitlab", owner="nightly-1", now=NOW)
        self.assertEqual(table.item["leaseExpiresAt"], "2026-09-23T07:00:00Z")

    def test_a_second_execution_cannot_take_a_live_lease(self):
        table = FakeTable()
        _lease(table).acquire("gitlab", owner="nightly-1", now=NOW)
        with self.assertRaises(SourceLocked):
            _lease(table).acquire("gitlab", owner="manual-2", now=NOW + timedelta(minutes=5))
        self.assertEqual(table.item["leaseOwner"], "nightly-1")  # incumbent keeps ownership

    def test_an_expired_lease_is_reclaimable(self):
        table = FakeTable()
        _lease(table, seconds=3600).acquire("gitlab", owner="dead-1", now=NOW)
        _lease(table, seconds=3600).acquire("gitlab", owner="manual-2", now=NOW + timedelta(hours=2))
        self.assertEqual(table.item["leaseOwner"], "manual-2")

    def test_a_retry_by_the_same_owner_keeps_its_live_lease(self):
        # Each exporter runs with reserved concurrency 1, so a Step Functions retry of `acquire` cannot run beside the first call, and `acquire`
        # writes no S3 object. A retried acquire by the same owner therefore succeeds.
        table = FakeTable()
        _lease(table).acquire("gitlab", owner="export#run-1", now=NOW)
        _lease(table).acquire("gitlab", owner="export#run-1", now=NOW + timedelta(minutes=1))
        self.assertEqual(table.item["leaseOwner"], "export#run-1")
        self.assertEqual(table.item["acquiredAt"], "2026-09-23T03:01:00Z")

    def test_sources_are_locked_independently(self):
        table = FakeControlTable()
        _lease(table).acquire("gitlab", owner="nightly-1", now=NOW)
        _lease(table).acquire("confluence", owner="manual-2", now=NOW)  # does not raise SourceLocked
        self.assertEqual({pk: i["leaseOwner"] for pk, i in table.items.items()},
                         {"lock#gitlab": "nightly-1", "lock#confluence": "manual-2"})

    def test_an_unexpected_error_is_not_swallowed_as_a_lock_conflict(self):
        class Boom(FakeTable):
            def put_item(self, **kwargs):
                raise RuntimeError("table on fire")

        with self.assertRaises(RuntimeError):
            _lease(Boom()).acquire("gitlab", owner="nightly-1", now=NOW)


class TestRelease(unittest.TestCase):
    def test_release_clears_the_lease(self):
        table = FakeTable()
        lease = _lease(table)
        lease.acquire("gitlab", owner="nightly-1", now=NOW)
        lease.release("gitlab", owner="nightly-1")
        self.assertIsNone(table.item)

    def test_release_is_conditional_on_still_owning_the_lease(self):
        # Without the ownership condition an expired run would strip the lease from whoever took
        # over, which is worse than the leak it was trying to avoid. Asserting the expression is
        # sent - not just that the row vanished - is what makes this test able to fail.
        table = FakeTable()
        lease = _lease(table)
        lease.acquire("gitlab", owner="nightly-1", now=NOW)
        lease.release("gitlab", owner="nightly-1")
        self.assertIn("leaseOwner = :me", table.conditions)

    def test_release_cannot_take_a_lease_that_has_changed_hands(self):
        # A run whose lease expired must not delete the new owner's lease.
        table = FakeTable()
        _lease(table, seconds=3600).acquire("gitlab", owner="dead-1", now=NOW)
        _lease(table, seconds=3600).acquire("gitlab", owner="live-2", now=NOW + timedelta(hours=2))
        _lease(table).release("gitlab", owner="dead-1")  # no raise
        self.assertIsNotNone(table.item)
        self.assertEqual(table.item["leaseOwner"], "live-2")
        self.assertEqual(table.deletes, [])

    def test_releasing_a_lease_owned_by_someone_else_is_not_an_error(self):
        # The owner may have already expired and been displaced; losing that race is not a failure,
        # and must never take the new owner's lease away.
        table = FakeTable()
        lease = _lease(table)
        lease.acquire("gitlab", owner="nightly-1", now=NOW)

        def boom(Key, ConditionExpression=None, **kwargs):  # noqa: N803
            raise ConditionalCheckFailed()

        table.delete_item = boom
        lease.release("gitlab", owner="nightly-1")  # mapped to a no-op, not re-raised
