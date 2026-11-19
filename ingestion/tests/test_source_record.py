"""Ticket 49 (D-70): the shared ingestion engine is the only writer of the source record.

The source record is the lease (``lock#<source>``) and the Source Watermark (``source#<source>``)
on the control table. The engine takes the lease at export start; the sync workflow then invokes
the engine again to COMMIT (one transaction: put the watermark, delete the lease on the condition
that this run still owns it) or to RELEASE (delete the lease only if still owned). The item shape
is pinned by ``contracts/source-record.contract.json``, which the TypeScript reader also tests.
"""
from __future__ import annotations

import json
import pathlib
import sys
import types
import unittest
from datetime import datetime, timezone
from unittest import mock

from common import engine
from common.engine import Document, PermanentDocumentError
from common.handler import Wiring, run_export
from common.lease import (
    LOCK_PK_PREFIX,
    WATERMARK_PK_PREFIX,
    DynamoSourceLease,
    LeaseLost,
    watermark_item,
)
from tests.fakes import export_all, export_summary
from tests.test_engine import Exact, FakeAdapter, Store
from tests.test_source_lease import FakeTable

CONTRACT = json.loads(
    (pathlib.Path(__file__).resolve().parents[2] / "contracts" / "source-record.contract.json").read_text("utf-8")
)
NOW = datetime(2026, 11, 18, 3, 0, 0, tzinfo=timezone.utc)
LATER = datetime(2026, 11, 18, 3, 40, 0, tzinfo=timezone.utc)


class _Cancelled(Exception):
    """Stands in for botocore's ClientError for a cancelled TransactWriteItems."""

    def __init__(self, reasons: list[str]) -> None:
        super().__init__("transaction cancelled")
        self.response = {
            "Error": {"Code": "TransactionCanceledException"},
            "CancellationReasons": [{"Code": r} for r in reasons],
        }


class FakeControlTable:
    """The control table, one item per ``pk``. Conditions are evaluated by ``FakeTable``, which
    parses the real expression. ``transact_write_items`` is all-or-nothing and, like DynamoDB,
    refuses two actions on one item. ``meta.client`` takes plain Python values because it stands
    in for a boto3 RESOURCE's client, which serialises AttributeValues itself (see lease.commit);
    ``TestWorkflowEntryPoints`` fakes only ``session.resource``, so a switch to a bare client fails there."""

    name = "control"

    def __init__(self) -> None:
        self.items: dict[str, dict] = {}
        self.transactions = 0
        self.meta = types.SimpleNamespace(client=types.SimpleNamespace(transact_write_items=self._transact))

    def _allowed(self, pk: str, condition, values) -> bool:
        return FakeTable(self.items.get(pk))._evaluate(condition, values or {})

    def put_item(self, Item, ConditionExpression=None, ExpressionAttributeValues=None):  # noqa: N803
        if not self._allowed(Item["pk"], ConditionExpression, ExpressionAttributeValues):
            raise _conditional()
        self.items[Item["pk"]] = dict(Item)

    def delete_item(self, Key, ConditionExpression=None, ExpressionAttributeValues=None):  # noqa: N803
        if not self._allowed(Key["pk"], ConditionExpression, ExpressionAttributeValues):
            raise _conditional()
        self.items.pop(Key["pk"], None)

    def get_item(self, Key, ConsistentRead=False):  # noqa: N803
        item = self.items.get(Key["pk"])
        return {"Item": dict(item)} if item else {}

    def _transact(self, TransactItems):  # noqa: N803
        self.transactions += 1
        pks = []
        reasons = []
        for action in TransactItems:
            (kind, body), = action.items()
            assert body["TableName"] == self.name
            pk = (body.get("Item") or body.get("Key"))["pk"]
            pks.append(pk)
            ok = self._allowed(pk, body.get("ConditionExpression"), body.get("ExpressionAttributeValues"))
            reasons.append("None" if ok else "ConditionalCheckFailed")
        if len(set(pks)) != len(pks):
            raise AssertionError("DynamoDB refuses two actions on one item in a transaction")
        if "ConditionalCheckFailed" in reasons:
            raise _Cancelled(reasons)
        for action in TransactItems:
            (kind, body), = action.items()
            if kind == "Put":
                self.items[body["Item"]["pk"]] = dict(body["Item"])
            elif kind == "Delete":
                self.items.pop(body["Key"]["pk"], None)
            else:
                raise AssertionError(f"unexpected transaction action {kind}")


def _conditional():
    exc = Exception("conditional request failed")
    exc.response = {"Error": {"Code": "ConditionalCheckFailedException"}}
    return exc


class QuarantiningAdapter(FakeAdapter):
    """``FakeAdapter`` whose ``broken`` keys fail permanently (quarantined, run still complete)."""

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


def _leased(table, owner="exec-1"):
    lease = DynamoSourceLease(table, lease_seconds=14400)
    lease.acquire("gitlab", owner=owner, now=NOW)
    return lease


class TestContract(unittest.TestCase):
    """The Python writer against ``contracts/source-record.contract.json``."""

    def test_the_watermark_item_matches_the_contract_example(self):
        example = CONTRACT["watermark"]["example"]
        commit = example["commit"]
        item = watermark_item(commit["source"], commit["export"], commit["jobId"], commit["indexedAt"])
        self.assertEqual(item, example["item"])
        self.assertEqual(sorted(item), sorted(CONTRACT["watermark"]["attributes"]))

    def test_the_lease_item_matches_the_contract(self):
        table = FakeControlTable()
        _leased(table)
        self.assertEqual(sorted(table.items["lock#gitlab"]), sorted(CONTRACT["lease"]["attributes"]))

    def test_key_prefixes_match_the_contract(self):
        self.assertEqual(LOCK_PK_PREFIX, CONTRACT["lease"]["pkPrefix"])
        self.assertEqual(WATERMARK_PK_PREFIX, CONTRACT["watermark"]["pkPrefix"])
        self.assertEqual(CONTRACT["partitionKey"], "pk")


class TestCommitThroughTheEngine(unittest.TestCase):
    """Watermark rules, driven from a real ``export_batch`` summary with in-memory fakes."""

    def test_a_quarantine_sets_partial_and_the_next_clean_commit_clears_it(self):
        table, store = FakeControlTable(), Store()
        docs = {"x/a.md": "A", "x/b.md": "B"}

        lease = _leased(table, "exec-1")
        lease.commit("gitlab", "exec-1", _export(QuarantiningAdapter(docs, broken={"x/b.md"}), store), "job-1", now=LATER)
        self.assertIs(table.items["source#gitlab"]["partial"], True)
        self.assertNotIn("lock#gitlab", table.items)  # the same transaction released the lease

        # The adapter's state format drops the quarantine, so the fixed document is read again.
        lease = _leased(table, "exec-2")
        lease.commit("gitlab", "exec-2", _export(QuarantiningAdapter(docs), store), "job-2", now=LATER)
        watermark = table.items["source#gitlab"]
        self.assertIs(watermark["partial"], False)
        self.assertEqual(watermark["jobId"], "job-2")
        self.assertEqual(watermark["snapshotCapturedAt"], "2026-11-18T03:00:00Z")
        self.assertEqual(watermark["indexedAt"], "2026-11-18T03:40:00Z")

    def test_an_incomplete_export_is_never_committed(self):
        table, store = FakeControlTable(), Store()
        adapter = FakeAdapter({"x/a.md": "A", "x/b.md": "B"}, unreadable={"x/b.md"})
        lease = _leased(table)
        with self.assertRaises(ValueError):
            lease.commit("gitlab", "exec-1", _export(adapter, store), "job-1", now=LATER)
        self.assertNotIn("source#gitlab", table.items)
        self.assertEqual(table.transactions, 0)
        self.assertIn("lock#gitlab", table.items)  # left for the release step

    def test_commit_is_one_transaction_with_no_second_action_on_the_lease(self):
        table = FakeControlTable()
        lease = _leased(table)
        lease.commit("gitlab", "exec-1", _export(FakeAdapter({"x/a.md": "A"}), Store()), "job-1", now=LATER)
        self.assertEqual(table.transactions, 1)


class TestCommitRefusesAnotherOwner(unittest.TestCase):
    def test_a_lease_owned_by_another_run_refuses_and_writes_nothing(self):
        table = FakeControlTable()
        table.items["lock#gitlab"] = {"pk": "lock#gitlab", "leaseOwner": "exec-2", "leaseExpiresAt": "x", "acquiredAt": "x"}
        lease = DynamoSourceLease(table, lease_seconds=14400)
        with self.assertRaises(LeaseLost):
            lease.commit("gitlab", "exec-1", _export(FakeAdapter({"x/a.md": "A"}), Store()), "job-1", now=LATER)
        self.assertNotIn("source#gitlab", table.items)
        self.assertEqual(table.items["lock#gitlab"]["leaseOwner"], "exec-2")

    def test_a_lease_that_is_gone_refuses(self):
        table = FakeControlTable()
        lease = DynamoSourceLease(table, lease_seconds=14400)
        with self.assertRaises(LeaseLost):
            lease.commit("gitlab", "exec-1", _export(FakeAdapter({"x/a.md": "A"}), Store()), "job-1", now=LATER)
        self.assertEqual(table.items, {})

    def test_a_retried_commit_that_already_landed_succeeds_without_writing(self):
        # A Step Functions retry of the commit task finds its own watermark and no lease.
        table = FakeControlTable()
        lease = _leased(table)
        export = _export(FakeAdapter({"x/a.md": "A"}), Store())
        lease.commit("gitlab", "exec-1", export, "job-1", now=LATER)
        before = dict(table.items)
        lease.commit("gitlab", "exec-1", export, "job-1", now=LATER)
        self.assertEqual(table.items, before)

    def test_a_delayed_retry_after_another_run_took_the_lease_is_refused(self):
        # Review 2026-11-18: the old run's commit landed, a new run took the lease, then the old
        # run's retry arrives. Its own job id is on the watermark, but it no longer owns the source.
        table = FakeControlTable()
        export = _export(FakeAdapter({"x/a.md": "A"}), Store())
        _leased(table, "old").commit("gitlab", "old", export, "job-old", now=LATER)
        _leased(table, "new")
        before = dict(table.items)
        with self.assertRaises(LeaseLost):
            DynamoSourceLease(table, lease_seconds=14400).commit("gitlab", "old", export, "job-old", now=LATER)
        self.assertEqual(table.items, before)
        self.assertEqual(table.items["lock#gitlab"]["leaseOwner"], "new")

    def test_a_cancellation_for_another_reason_is_not_read_as_a_lost_lease(self):
        table = FakeControlTable()
        lease = _leased(table)

        def conflict(TransactItems):  # noqa: N803
            raise _Cancelled(["TransactionConflict", "None"])

        table.meta.client.transact_write_items = conflict
        with self.assertRaises(_Cancelled):
            lease.commit("gitlab", "exec-1", _export(FakeAdapter({"x/a.md": "A"}), Store()), "job-1", now=LATER)


class TestWorkflowEntryPoints(unittest.TestCase):
    """``run_export`` with ``action`` set is the commit or release step the workflow invokes. It
    never builds the source wiring, so it cannot export."""

    def _invoke(self, table, event):
        session = types.SimpleNamespace(resource=lambda _name: types.SimpleNamespace(Table=lambda _t: table))
        boto3 = types.SimpleNamespace(session=types.SimpleNamespace(Session=lambda **_kw: session))

        def build(_session):
            raise AssertionError("commit and release must not build the export wiring")

        env = {"CONTROL_TABLE_NAME": "control", "SOURCE_LEASE_SECONDS": "14400", "SOURCE_NAME": "gitlab"}
        ctx = types.SimpleNamespace(aws_request_id="req-1")
        with mock.patch.dict(sys.modules, {"boto3": boto3}), mock.patch.dict("os.environ", env, clear=True):
            return run_export(event, ctx, build)

    def test_commit_writes_the_watermark_and_releases_the_lease(self):
        table = FakeControlTable()
        _leased(table, "exec-1")
        export = _export(FakeAdapter({"x/a.md": "A"}), Store())
        out = self._invoke(table, {"action": "commit", "owner": "exec-1", "source": "gitlab", "export": export, "jobId": "job-1"})
        self.assertEqual(out, {"committed": True, "partial": False})
        self.assertEqual(table.items["source#gitlab"]["jobId"], "job-1")
        self.assertNotIn("lock#gitlab", table.items)

    def test_release_deletes_the_lease_only_for_its_owner(self):
        table = FakeControlTable()
        _leased(table, "exec-1")
        self._invoke(table, {"action": "release", "owner": "exec-2", "source": "gitlab"})
        self.assertEqual(table.items["lock#gitlab"]["leaseOwner"], "exec-1")
        self._invoke(table, {"action": "release", "owner": "exec-1", "source": "gitlab"})
        self.assertNotIn("lock#gitlab", table.items)

    def test_an_entry_point_without_an_owner_is_refused(self):
        table = FakeControlTable()
        with self.assertRaises(ValueError):
            self._invoke(table, {"action": "release", "source": "gitlab"})


class TestDesign69Locks(unittest.TestCase):
    """Design 69 v5.3 section 3: 1 lock item per source, 2 owner kinds (``export#<run>``,
    ``ingest#<run>``). ``acquire`` adds a hold or reports who holds it; a retried acquire by the
    same owner succeeds (reserved concurrency 1 means it cannot run beside the first call, D20)."""

    def _acquire(self, table, owner, plan=False, source="gitlab"):
        from tests.sync_support import invoke
        return invoke(table, {"action": "acquire", "owner": owner, "source": source, "plan": plan})

    def test_a_fresh_source_is_acquired_and_the_item_keeps_its_4_fields(self):
        table = FakeControlTable()
        self.assertEqual(self._acquire(table, "export#run-1"), {"acquired": True})
        self.assertEqual(set(table.items["lock#gitlab"]), set(CONTRACT["lease"]["attributes"]))
        self.assertEqual(table.items["lock#gitlab"]["leaseOwner"], "export#run-1")

    def test_a_retried_acquire_by_the_same_owner_succeeds(self):
        table = FakeControlTable()
        self._acquire(table, "ingest#run-1")
        self.assertEqual(self._acquire(table, "ingest#run-1"), {"acquired": True})

    def test_export_and_ingest_owners_exclude_each_other(self):
        for holder, other in (("export#run-1", "ingest#run-1"), ("ingest#run-1", "export#run-2"),
                              ("export#run-1", "export#run-2"), ("ingest#run-1", "ingest#run-2")):
            table = FakeControlTable()
            self._acquire(table, holder)
            with self.assertLogs("common.protocol", "INFO") as logs:
                self.assertEqual(self._acquire(table, other), {"acquired": False, "heldBy": holder})
            self.assertEqual(table.items["lock#gitlab"]["leaseOwner"], holder)
            line = next(r for r in logs.output if "RAG_SYNC_SOURCE_SKIPPED" in r)
            self.assertEqual(json.loads(line.split("RAG_SYNC_SOURCE_SKIPPED ", 1)[1])["heldBy"], holder)

    def test_an_expired_hold_is_taken_over(self):
        table = FakeControlTable()
        table.items["lock#gitlab"] = {"pk": "lock#gitlab", "leaseOwner": "export#old",
                                      "leaseExpiresAt": "2000-01-01T00:00:00Z", "acquiredAt": "1999-12-31T00:00:00Z"}
        self.assertEqual(self._acquire(table, "export#run-1"), {"acquired": True})
        self.assertEqual(table.items["lock#gitlab"]["leaseOwner"], "export#run-1")

    def test_release_by_another_owner_does_nothing(self):
        from tests.sync_support import invoke
        table = FakeControlTable()
        self._acquire(table, "export#run-1")
        out = invoke(table, {"action": "release", "owner": "ingest#run-1", "source": "gitlab"})
        self.assertEqual(out, {"released": True})
        self.assertEqual(table.items["lock#gitlab"]["leaseOwner"], "export#run-1")

    def test_commit_by_the_ingest_owner_writes_the_watermark_and_removes_the_lock_in_1_transaction(self):
        from tests.sync_support import invoke
        table = FakeControlTable()
        self._acquire(table, "ingest#run-1")
        export = {"exportComplete": True, "snapshotCapturedAt": "2026-11-19T03:00:04.123000Z", "quarantined": 0, "stale": 0}
        out = invoke(table, {"action": "commit", "owner": "ingest#run-1", "source": "gitlab", "export": export, "jobId": "job-1"})
        self.assertEqual(out, {"committed": True, "partial": False})
        self.assertEqual(table.transactions, 1)
        self.assertEqual(table.items["source#gitlab"]["snapshotCapturedAt"], "2026-11-19T03:00:04.123000Z")
        self.assertNotIn("lock#gitlab", table.items)

    def test_every_action_refuses_another_source(self):
        from tests.sync_support import invoke
        for action in ("acquire", "exportBatch", "summarise", "release", "commit"):
            table = FakeControlTable()
            with self.assertRaisesRegex(ValueError, "SOURCE_NAME"):
                invoke(table, {"action": action, "owner": "export#run-1", "source": "confluence"})
            self.assertEqual(table.items, {})

    def test_commit_and_release_without_a_source_are_refused(self):
        # Slice 69e (D-131 item 3, D-133): the exception for the old machine, which sent no
        # source, is gone. Every action now names its source.
        from tests.sync_support import invoke
        for event in ({"action": "release", "owner": "ingest#run-1"},
                      {"action": "commit", "owner": "ingest#run-1", "export": {}, "jobId": "job-1"}):
            table = FakeControlTable()
            _leased(table, "ingest#run-1")
            with self.assertRaisesRegex(ValueError, "SOURCE_NAME"):
                invoke(table, event)
            self.assertEqual(table.items["lock#gitlab"]["leaseOwner"], "ingest#run-1")

    def test_acquire_without_a_lock_duration_is_refused(self):
        # SOURCE_LEASE_SECONDS has no default: a lock shorter than the machine timeout would let an
        # expired lock hide a live holder (design 69 section 6.2).
        from tests.sync_support import ENV, invoke
        table = FakeControlTable()
        with mock.patch.dict(ENV, {"SOURCE_LEASE_SECONDS": ""}):
            with self.assertRaisesRegex(ValueError, "SOURCE_LEASE_SECONDS"):
                invoke(table, {"action": "acquire", "owner": "export#run-1", "source": "gitlab", "plan": False})
        self.assertEqual(table.items, {})


if __name__ == "__main__":
    unittest.main()
