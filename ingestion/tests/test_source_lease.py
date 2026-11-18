"""F4 regression: exclusive source ownership, taken BEFORE any export mutation.

Overlap protection used to begin at StartIngestionJob - after the exporter had already written
S3 objects, exact rows and the manifest. A manual run overlapping a scheduled run could therefore let
an OLDER export finish last and win: its stale body, its exact row and its manifest overwrote the
newer ones. A later Bedrock ConflictException cannot undo writes that already landed, and if the
first job had finished, the second start could succeed too.

The lease closes that window. It is acquired by the exporter itself, as its first action, so there
is no gap between "ownership proven" and "writing starts", and it is held through indexing so the
watermark cannot be recorded by a run that no longer owns the source.

Safety of expiry is by construction, not by hope: the lease outlives the exporter's own Lambda
timeout, so an expired lease proves the writer is gone rather than merely quiet. That relationship
is asserted in infra (see the sync-workflow fitness test), and the lease logic itself is here.
"""
from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

from common.lease import SourceLocked, DynamoSourceLease, lease_source, locked_summary


class _ConditionalCheckFailed(Exception):
    """Stands in for botocore's ClientError with that code, without importing botocore."""

    def __init__(self) -> None:
        super().__init__("conditional request failed")
        self.response = {"Error": {"Code": "ConditionalCheckFailedException"}}


class FakeTable:
    """DynamoDB Table double that EVALUATES the condition expression it is given.

    It deliberately does not re-implement the lease rules. An earlier version did, and that made
    the tests unable to fail: deleting a clause from the production condition left every test
    green. This parses the actual string, so the assertions below are about the expression the
    adapter really sends.

    It also models DynamoDB's semantics for a MISSING attribute, which are unforgiving and were
    previously modelled backwards: a comparison against an absent attribute is FALSE, not "free".
    An item that somehow lacks `leaseExpiresAt` is therefore locked forever - worth having the
    tests able to see that.
    """

    def __init__(self, item: dict | None = None) -> None:
        self.item = item
        self.puts: list[dict] = []
        self.deletes: list[dict] = []
        self.conditions: list[str] = []

    def get_item(self, Key, ConsistentRead=False):  # noqa: N803 - the one item, or none (ticket 07 reads the watermark)
        return {"Item": dict(self.item)} if self.item and self.item.get("pk") == Key["pk"] else {}

    def _evaluate(self, expression: str, values: dict) -> bool:
        if expression is None:
            return True
        self.conditions.append(expression)
        held = self.item
        for clause in [c.strip() for c in expression.split(" OR ")]:
            if clause.startswith("attribute_not_exists("):
                attr = clause[len("attribute_not_exists(") : -1]
                if held is None or attr not in held:
                    return True
                continue
            for op in ("<=", ">=", "<", ">", "="):
                if f" {op} " in clause:
                    attr, placeholder = [part.strip() for part in clause.split(f" {op} ", 1)]
                    if held is None or attr not in held:
                        break  # DynamoDB: a comparison on an absent attribute is false
                    actual, expected = held[attr], values[placeholder]
                    if (
                        (op == "=" and actual == expected)
                        or (op == "<=" and actual <= expected)
                        or (op == ">=" and actual >= expected)
                        or (op == "<" and actual < expected)
                        or (op == ">" and actual > expected)
                    ):
                        return True
                    break
            else:
                raise AssertionError(f"FakeTable cannot evaluate clause: {clause!r}")
        return False

    def put_item(self, Item, ConditionExpression=None, ExpressionAttributeValues=None):  # noqa: N803 - boto3 casing
        if not self._evaluate(ConditionExpression, ExpressionAttributeValues or {}):
            raise _ConditionalCheckFailed()
        self.item = dict(Item)
        self.puts.append(dict(Item))

    def delete_item(self, Key, ConditionExpression=None, ExpressionAttributeValues=None):  # noqa: N803
        if not self._evaluate(ConditionExpression, ExpressionAttributeValues or {}):
            raise _ConditionalCheckFailed()
        self.deletes.append(dict(Key))
        self.item = None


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

    def test_a_run_cannot_displace_its_own_live_lease(self):
        # A Step Functions task retry carries the SAME execution name, and
        # Lambda.ClientExecutionTimeoutException means the first invocation may still be running.
        # Letting the retry "re-acquire" would put two exporters on one source - the lost update
        # the lease exists to prevent, wearing the owner's name.
        table = FakeTable()
        _lease(table).acquire("gitlab", owner="nightly-1", now=NOW)
        with self.assertRaises(SourceLocked):
            _lease(table).acquire("gitlab", owner="nightly-1", now=NOW + timedelta(minutes=1))

    def test_sources_are_locked_independently(self):
        table = FakeTable()
        _lease(table).acquire("gitlab", owner="nightly-1", now=NOW)
        other = FakeTable()
        _lease(other).acquire("confluence", owner="manual-2", now=NOW)
        self.assertEqual(other.item["pk"], "lock#confluence")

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
            raise _ConditionalCheckFailed()

        table.delete_item = boom
        lease.release("gitlab", owner="nightly-1")  # mapped to a no-op, not re-raised


class TestLeaseSourceWiring(unittest.TestCase):
    """The composition-root helper both exporters call before their first write."""

    def setUp(self):
        self.table = FakeTable()
        self.factory = lambda name: self.table

    def _env(self, **over):
        env = {
            "SOURCE_NAME": "gitlab",
            "CONTROL_TABLE_NAME": "control",
            "SOURCE_LEASE_SECONDS": "14400",
        }
        env.update(over)
        return env

    def test_takes_the_lease_for_the_invoking_execution(self):
        lease, source, owner = lease_source(
            self.factory, self._env(), {"owner": "nightly-7"}, "req-1"
        )
        self.assertIsNotNone(lease)
        self.assertEqual((source, owner), ("gitlab", "nightly-7"))
        self.assertEqual(self.table.item["leaseOwner"], "nightly-7")

    def test_a_direct_invocation_is_still_exclusive(self):
        # Falling back to the request id keeps two direct invocations from sharing one anonymous
        # owner that either could displace.
        _lease_, _source, owner = lease_source(self.factory, self._env(), {}, "req-1")
        self.assertEqual(owner, "req-1")
        with self.assertRaises(SourceLocked):
            lease_source(self.factory, self._env(), {}, "req-2")

    def test_no_control_table_means_no_lease_rather_than_a_crash(self):
        # The standalone/legacy shape predates the workflow and has only ever had one writer.
        lease, source, owner = lease_source(
            self.factory, self._env(CONTROL_TABLE_NAME=""), {}, "req-1"
        )
        self.assertIsNone(lease)
        self.assertEqual(source, "gitlab")
        self.assertEqual(self.table.puts, [])

    def test_a_missing_source_name_is_a_configuration_error(self):
        with self.assertRaises(ValueError):
            lease_source(self.factory, self._env(SOURCE_NAME=""), {}, "req-1")

    def test_a_held_source_stops_the_export_before_it_writes(self):
        lease_source(self.factory, self._env(), {"owner": "nightly-7"}, "req-1")
        with self.assertRaises(SourceLocked):
            lease_source(self.factory, self._env(), {"owner": "manual-8"}, "req-2")


class TestLockedOutcomeIsData(unittest.TestCase):
    """Contention is reported as a RETURNED FIELD, not as a Lambda error name.

    AWS documents that unhandled Lambda errors "were historically reported only as
    `Lambda.Unknown`", so a Step Functions `ErrorEquals` match on a Python exception class name is
    runtime-dependent. The workflow branches on `sourceLocked` with a Choice instead, which is
    deterministic - the same shape already used for `exportComplete`.
    """

    def test_a_locked_run_reports_itself_and_claims_no_snapshot(self):
        summary = locked_summary("2026-09-23T03:00:00Z")
        self.assertIs(summary["sourceLocked"], True)
        # Belt and braces: even if the branch were rewired, this cannot read as a verified snapshot.
        self.assertIs(summary["exportComplete"], False)
        self.assertIs(summary["ingest_triggered"], False)

    def test_a_normal_run_declares_it_is_not_locked(self):
        # The Choice compares against true, so the field must be present and false on the happy
        # path rather than absent - an absent field would fail the state at runtime.
        from gitlab_export.handler import export_summary
        from gitlab_export.sync import run_sync
        from tests.fakes import FakeExactIndex, FakeGitLab, FakeKbSync, FakeStore
        from gitlab_export.models import SourceDoc

        result = run_sync(
            FakeGitLab([SourceDoc("a.md", "r", "c1", "hello", "http://u/a", "A", ())]),
            FakeStore(), FakeExactIndex(), FakeKbSync(),
        )
        summary = export_summary(result, "2026-09-23T03:00:00Z")
        self.assertIs(summary["sourceLocked"], False)

    def test_both_summaries_share_the_fields_the_workflow_branches_on(self):
        from gitlab_export.handler import export_summary
        from gitlab_export.sync import run_sync
        from tests.fakes import FakeExactIndex, FakeGitLab, FakeKbSync, FakeStore
        from gitlab_export.models import SourceDoc

        normal = export_summary(
            run_sync(
                FakeGitLab([SourceDoc("a.md", "r", "c1", "hello", "http://u/a", "A", ())]),
                FakeStore(), FakeExactIndex(), FakeKbSync(),
            ),
            "2026-09-23T03:00:00Z",
        )
        locked = locked_summary("2026-09-23T03:00:00Z")
        for field in ("sourceLocked", "exportComplete", "snapshotCapturedAt"):
            self.assertIn(field, normal)
            self.assertIn(field, locked)


if __name__ == "__main__":
    unittest.main()


class LeaseSecondsIsRequired(unittest.TestCase):
    """SOURCE_LEASE_SECONDS is un-defaulted: a lease of a duration nobody chose is worse than a
    cold-start failure, because a lease shorter than the workflow timeout silently breaks the
    'expired means dead, not slow' property that makes handing ownership over safe."""

    def setUp(self) -> None:
        self.table = FakeTable()
        self.factory = lambda name: self.table

    def _env(self, **overrides):
        env = {
            "SOURCE_NAME": "gitlab",
            "CONTROL_TABLE_NAME": "control",
            "SOURCE_LEASE_SECONDS": "14400",
        }
        env.update(overrides)
        return env

    def test_missing_lease_seconds_fails_fast_rather_than_assuming_four_hours(self) -> None:
        env = self._env()
        del env["SOURCE_LEASE_SECONDS"]
        with self.assertRaises(ValueError) as caught:
            lease_source(self.factory, env, {}, "req-1")
        self.assertIn("SOURCE_LEASE_SECONDS", str(caught.exception))

    def test_empty_lease_seconds_is_treated_as_missing(self) -> None:
        with self.assertRaises(ValueError):
            lease_source(self.factory, self._env(SOURCE_LEASE_SECONDS=""), {}, "req-1")

    def test_an_unleased_source_never_reads_it(self) -> None:
        # No CONTROL_TABLE_NAME means leasing is off entirely, and the exporter returns before it
        # would need the duration - so the new requirement must not break that path.
        env = self._env()
        del env["CONTROL_TABLE_NAME"]
        del env["SOURCE_LEASE_SECONDS"]
        lease, source, owner = lease_source(self.factory, env, {}, "req-1")
        self.assertIsNone(lease)
        self.assertEqual(source, "gitlab")
        self.assertEqual(owner, "")
