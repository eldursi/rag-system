"""Exclusive source ownership for the ingestion sync (F4, D-28).

Two overlapping executions must never both write, or an older snapshot can overwrite newer
evidence. Design 69 v5.3 (section 3): 1 lock item per source, and each workflow adds and removes
its own hold on it:

* ExportAll adds an ``export#<run>`` hold (the ``acquire`` action) before its first write and
  removes it at the end of that source's branch. ``exportBatch`` re-reads the lock before its first
  read and at every checkpoint (``LockLost``).
* IngestAll adds an ``ingest#<run>`` hold before it starts the job; the commit removes it in the
  same transaction as the watermark, so a run that lost ownership can never mark its source fresh.
* Expiry is safe by construction rather than by timing luck: the lock (``SOURCE_LOCK``, 24 h 30
  min) outlives each machine's 24 h timeout plus 1 exporter call, so a lapsed lock proves the
  holder has stopped, not merely slowed down.

One writer (ticket 49, D-70): this module is the only writer of the source record - the lease
(`lock#<source>`) and the Source Watermark (`source#<source>`). The sync machines write no
DynamoDB item; they invoke the exporter Lambda with `action` set (see common.protocol):

* `commit` after a COMPLETE job with zero document failures and a complete export: ONE
  TransactWriteItems puts the watermark and deletes the lease on the condition that this run
  still owns it. There is no separate ConditionCheck on the lease, because DynamoDB refuses two
  actions on one item in a transaction; the conditional Delete is the ownership check.
* `release` on every other path: delete the lease only if still owned. Lease expiry stays the
  backstop.

The item shape is pinned by contracts/source-record.contract.json, which the TypeScript reader
(src/adapters/dynamo/dynamo-freshness-gate.ts) tests too. Attribute names are deliberately NOT
DynamoDB reserved words (`owner` is reserved; `leaseOwner` is not), so the expressions stay
readable without attribute-name aliases.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from .engine import utc_iso

log = logging.getLogger(__name__)

LOCK_PK_PREFIX = "lock#"
WATERMARK_PK_PREFIX = "source#"
OWNER_ATTR = "leaseOwner"
EXPIRES_ATTR = "leaseExpiresAt"

_RELEASE_CONDITION = f"{OWNER_ATTR} = :me"
# Free when nobody holds it, the holder's lock has lapsed, or this owner already holds it (design
# 69 v5.3 section 3.5). The "or own" clause makes a retried `acquire` succeed. It is safe because
# each exporter runs with reserved concurrency 1 (D20): a retry can never run beside the first
# call, and `acquire` writes no S3 object. Slice 69e removed the old whole-source export, the only
# caller that took the lock without this clause (D-133).
_ACQUIRE_CONDITION = f"attribute_not_exists(pk) OR {EXPIRES_ATTR} <= :now OR {_RELEASE_CONDITION}"


class SourceLocked(Exception):
    """Another live execution owns this source. The caller must not export or index it.

    Deliberately NOT used as a Step Functions catch selector. AWS documents that unhandled Lambda
    errors "were historically reported only as `Lambda.Unknown`", so matching a Python exception
    class name in `ErrorEquals` is runtime-dependent. The `acquire` action therefore catches this
    and RETURNS `{acquired: false, heldBy}`, which the machines branch on with a Choice.
    """


class LockLost(Exception):
    """``exportBatch`` (design 69): the source lock is not, or no longer, this run's. Raised before
    the first read or at a checkpoint, so nothing more is written."""


class LeaseLost(Exception):
    """The commit found the lease owned by another run, or gone. Nothing was written: the
    transaction is all-or-nothing. Raised (not returned) so the workflow alerts and fails."""


def _is_conditional_failure(exc: Exception) -> bool:
    response = getattr(exc, "response", None)
    if not isinstance(response, dict):
        return False
    return response.get("Error", {}).get("Code") == "ConditionalCheckFailedException"


def _is_ownership_cancellation(exc: Exception) -> bool:
    """A cancelled transaction whose reason is a failed condition (the lease Delete's).
    botocore merges the modeled error members (`CancellationReasons`) into the top level of
    `exc.response` (botocore/endpoint.py `_add_modeled_error_fields`, checked 2026-11-18)."""
    response = getattr(exc, "response", None)
    if not isinstance(response, dict) or response.get("Error", {}).get("Code") != "TransactionCanceledException":
        return False
    return any(r.get("Code") == "ConditionalCheckFailed" for r in response.get("CancellationReasons") or [])


def watermark_item(source: str, export: dict, job_id: str, indexed_at: str) -> dict:
    """The Source Watermark for one verified run (contracts/source-record.contract.json).

    ``export`` is the summary the ``summarise`` action returned (``common.protocol``). Only a complete
    export may be recorded (F3). ``partial`` is true while documents could not be updated
    (quarantined, or in a stale project or space - ticket 07); the next commit with neither
    clears it, because the Put replaces the item."""
    if export.get("exportComplete") is not True:
        raise ValueError(f"refusing to record a watermark for {source}: the export was not complete")
    if not job_id:
        raise ValueError(f"refusing to record a watermark for {source}: no ingestion job id")
    return {
        "pk": f"{WATERMARK_PK_PREFIX}{source}",
        "snapshotCapturedAt": export["snapshotCapturedAt"],
        "indexedAt": indexed_at,
        "jobId": job_id,
        "partial": export["quarantined"] > 0 or export["stale"] > 0,
    }


class DynamoSourceLease:
    """Leases one source at a time on the control table (``lock#<source>``)."""

    def __init__(self, table, lease_seconds: int) -> None:
        self._table = table
        self._lease_seconds = lease_seconds

    def acquire(self, source: str, owner: str, now: datetime | None = None) -> str:
        """Take exclusive ownership of ``source``, or raise :class:`SourceLocked`.

        Returns the lease expiry, which the caller may log. Any error that is NOT a conditional
        check failure propagates unchanged: an unavailable control table is an outage, not a
        licence to export without ownership. A lock that ``owner`` already holds is taken again
        (a retried ``acquire``, design 69 section 3.5).
        """
        moment = now or datetime.now(timezone.utc)
        expires_at = utc_iso(moment + timedelta(seconds=self._lease_seconds))
        values = {":now": utc_iso(moment), ":me": owner}
        try:
            self._table.put_item(
                Item={
                    "pk": f"{LOCK_PK_PREFIX}{source}",
                    OWNER_ATTR: owner,
                    EXPIRES_ATTR: expires_at,
                    "acquiredAt": utc_iso(moment),
                },
                ConditionExpression=_ACQUIRE_CONDITION,
                ExpressionAttributeValues=values,
            )
        except Exception as exc:  # noqa: BLE001 - re-raised unless it is the conditional failure
            if _is_conditional_failure(exc):
                raise SourceLocked(
                    f"source {source} is already owned by another sync execution"
                ) from exc
            raise
        log.info("acquired %s lease for %s until %s", source, owner, expires_at)
        return expires_at

    def commit(self, source: str, owner: str, export: dict, job_id: str, now: datetime | None = None) -> dict:
        """Record the watermark and release the lease in one transaction, only while ``owner``
        still holds the lease. Raises :class:`LeaseLost` (nothing written) otherwise.

        A retry of a commit that already landed finds its own job id on the watermark and
        returns without writing. Returns the item written."""
        item = watermark_item(source, export, job_id, utc_iso(now or datetime.now(timezone.utc)))
        table_name = self._table.name
        # Plain Python values are correct here, NOT AttributeValue maps: the table comes from
        # `session.resource("dynamodb").Table(...)`, and boto3 registers its serializer on that
        # resource's `meta.client` for every DynamoDB operation (boto3/dynamodb/transform.py,
        # DynamoDBHighLevelResource). Pre-serialising with TypeSerializer would serialise twice.
        # A bare `boto3.client("dynamodb")` would need the maps.
        try:
            self._table.meta.client.transact_write_items(
                TransactItems=[
                    {"Put": {"TableName": table_name, "Item": item}},
                    {
                        "Delete": {
                            "TableName": table_name,
                            "Key": {"pk": f"{LOCK_PK_PREFIX}{source}"},
                            "ConditionExpression": _RELEASE_CONDITION,
                            "ExpressionAttributeValues": {":me": owner},
                        }
                    },
                ]
            )
        except Exception as exc:  # noqa: BLE001 - re-raised unless the lease Delete's condition failed
            if not _is_ownership_cancellation(exc):
                raise
            # A retry is only ours while no other run holds the lease (review 2026-11-18): a
            # delayed retry after a new run acquired it must not report the old commit as fresh.
            lock = self._table.get_item(Key={"pk": f"{LOCK_PK_PREFIX}{source}"}, ConsistentRead=True).get("Item")
            current = self._table.get_item(Key={"pk": item["pk"]}, ConsistentRead=True).get("Item")
            if (not lock or lock.get(OWNER_ATTR) == owner) and current and current.get("jobId") == job_id:
                log.info("%s watermark for job %s was already committed", source, job_id)
                return current
            raise LeaseLost(f"{owner} no longer owns the {source} lease; watermark not recorded") from exc
        log.info("committed %s watermark for job %s (partial=%s)", source, job_id, item["partial"])
        return item

    def holder(self, source: str) -> dict:
        """The lock item of ``source`` as it is now (strongly consistent), or {} when free."""
        return self._table.get_item(Key={"pk": f"{LOCK_PK_PREFIX}{source}"}, ConsistentRead=True).get("Item") or {}

    def last_snapshot(self, source: str) -> str:
        """The Source Watermark's ``snapshotCapturedAt``, or "" before the first commit. The
        engine records it as the last good sync of a project that goes stale (ticket 07)."""
        item = self._table.get_item(Key={"pk": f"{WATERMARK_PK_PREFIX}{source}"}, ConsistentRead=True).get("Item")
        return (item or {}).get("snapshotCapturedAt", "")

    def release(self, source: str, owner: str) -> None:
        """Give up ownership. Losing the lease to a new owner is not an error - it means this
        execution had already expired, and taking the incumbent's lease away would be the bug."""
        try:
            self._table.delete_item(
                Key={"pk": f"{LOCK_PK_PREFIX}{source}"},
                ConditionExpression=_RELEASE_CONDITION,
                ExpressionAttributeValues={":me": owner},
            )
        except Exception as exc:  # noqa: BLE001
            if _is_conditional_failure(exc):
                log.warning("lease for %s was no longer owned by %s; leaving it alone", source, owner)
                return
            raise


def settle_source(table_factory, env, event) -> dict:
    """The workflow's two entry points after the export (ticket 49): ``commit`` or ``release``.

    The source comes from this Lambda's own ``SOURCE_NAME``, never from the event, so a branch can
    only settle its own source. ``owner`` is the execution name the lease was taken for.
    """
    action = event["action"]
    source = env.get("SOURCE_NAME", "")
    table_name = env.get("CONTROL_TABLE_NAME")
    owner = event.get("owner")
    if not source or not table_name or not owner:
        raise ValueError(f"{action} needs SOURCE_NAME, CONTROL_TABLE_NAME and the lease owner")
    # The lease duration only matters when acquiring; commit and release never take a lease.
    lease = DynamoSourceLease(table_factory(table_name), lease_seconds=0)
    if action == "commit":
        item = lease.commit(source, owner, event["export"], event["jobId"])
        return {"committed": True, "partial": item["partial"]}
    if action == "release":
        lease.release(source, owner)
        return {"released": True}
    raise ValueError(f"unknown source-record action {action!r}")
