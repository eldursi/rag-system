"""Exclusive source ownership for the ingestion sync (F4, D-28).

Two overlapping executions must never both write, or an older snapshot can overwrite newer
evidence. A source is therefore leased before the first mutation and held through indexing:

* The exporter takes the lease as its FIRST action, in the same process that does the writing, so
  there is no window between proving ownership and using it.
* The lease ends only after the branch has recorded (or deliberately withheld) the source
  watermark, so a run that lost ownership can never mark its source fresh.
* Expiry is safe by construction rather than by timing luck: the lease outlives the exporter's own
  Lambda timeout by a wide margin, so a lapsed lease proves the writer is dead, not merely slow.
  An expired owner cannot still be writing when ownership transfers.

One writer (ticket 49, D-70): this module is the only writer of the source record - the lease
(`lock#<source>`) and the Source Watermark (`source#<source>`). The sync workflow writes no
DynamoDB item; it invokes the exporter Lambda again with `action` set (see common.handler):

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

# Free only when nobody holds it or the incumbent's lease has lapsed.
#
# There is deliberately NO "or I already own it" clause. It reads like harmless idempotence and is
# the opposite: a Step Functions task retry carries the same execution name, and
# `Lambda.ClientExecutionTimeoutException` means the SDK stopped waiting while the first
# invocation is STILL RUNNING. A self-matching condition would let the retry take the lease and
# write S3 objects, exact rows and the manifest alongside the invocation it was meant to replace -
# the exact lost update this lease exists to prevent, sourced from one execution instead of two.
# The export task also disables those retries (see sync-workflow-construct.ts); this is the second
# lock on the same door, so re-enabling them cannot silently reopen the hole.
_ACQUIRE_CONDITION = f"attribute_not_exists(pk) OR {EXPIRES_ATTR} <= :now"
_RELEASE_CONDITION = f"{OWNER_ATTR} = :me"
# Design 69 v5.3 (section 3.5): the `acquire` action of the new protocol adds "or I own it". Each
# exporter then runs with reserved concurrency 1 (D20, slice 69e), so a retried acquire can never
# run beside the first call, and it writes no S3 object. Until 69e removes today's machine, its
# export keeps the condition above.
_ACQUIRE_OR_OWN_CONDITION = f"{_ACQUIRE_CONDITION} OR {_RELEASE_CONDITION}"


class SourceLocked(Exception):
    """Another live execution owns this source. The caller must not export or index it.

    Deliberately NOT used as a Step Functions catch selector. AWS documents that unhandled Lambda
    errors "were historically reported only as `Lambda.Unknown`", so matching a Python exception
    class name in `ErrorEquals` is runtime-dependent. The handler therefore catches this and
    RETURNS `sourceLocked: true` instead, which the workflow branches on with a Choice - the same
    deterministic, integration-independent shape used for `exportComplete`.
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

    ``export`` is the summary the export returned (``engine.export_summary``). Only a complete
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

    def acquire(self, source: str, owner: str, now: datetime | None = None, *, or_own: bool = False) -> str:
        """Take exclusive ownership of ``source``, or raise :class:`SourceLocked`.

        Returns the lease expiry, which the caller may log. Any error that is NOT a conditional
        check failure propagates unchanged: an unavailable control table is an outage, not a
        licence to export without ownership. ``or_own`` also accepts a lock that ``owner``
        already holds (design 69, the ``acquire`` action only).
        """
        moment = now or datetime.now(timezone.utc)
        expires_at = utc_iso(moment + timedelta(seconds=self._lease_seconds))
        values = {":now": utc_iso(moment), **({":me": owner} if or_own else {})}
        try:
            self._table.put_item(
                Item={
                    "pk": f"{LOCK_PK_PREFIX}{source}",
                    OWNER_ATTR: owner,
                    EXPIRES_ATTR: expires_at,
                    "acquiredAt": utc_iso(moment),
                },
                ConditionExpression=_ACQUIRE_OR_OWN_CONDITION if or_own else _ACQUIRE_CONDITION,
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


def lease_source(table_factory, env, event, request_id: str) -> tuple[object | None, str, str]:
    """Composition-root helper: take the source lease if this deployment has a control table.

    Returns ``(lease, source, owner)``; ``lease`` is None when no control table is configured,
    which is the standalone/legacy shape that predates the sync workflow and has only ever had a
    single writer. Raises :class:`SourceLocked` when another live execution owns the source - the
    caller must then export nothing.

    ``owner`` is the Step Functions execution name when the workflow invoked us. Falling back to
    the Lambda request id keeps a direct invocation exclusive too, rather than sharing one
    anonymous owner that every caller could displace.
    """
    source = env.get("SOURCE_NAME", "")
    if not source:
        raise ValueError("SOURCE_NAME must be configured so the export can lease its source")
    table_name = env.get("CONTROL_TABLE_NAME")
    if not table_name:
        return None, source, ""
    owner = (event or {}).get("owner") or request_id
    # No default on purpose: infra derives `SOURCE_LEASE_SECONDS` from `SYNC_MACHINE_TIMEOUT` and
    # sets it with CONTROL_TABLE_NAME. A guessed duration shorter than the workflow timeout would
    # break the rule that an expired lease proves the writer is dead.
    lease_seconds = env.get("SOURCE_LEASE_SECONDS")
    if not lease_seconds:
        raise ValueError(
            "SOURCE_LEASE_SECONDS must be configured wherever CONTROL_TABLE_NAME is: the lease must "
            "outlive the sync workflow's own timeout, and that duration is not ours to guess"
        )
    lease = DynamoSourceLease(table_factory(table_name), lease_seconds=int(lease_seconds))
    lease.acquire(source, owner=owner)
    return lease, source, owner


def workflow_will_release(event) -> bool:
    """True when the sync workflow invoked us and therefore owns releasing the lease.

    A DIRECT invocation - a console test, a DLQ redrive, debugging - has no workflow behind it,
    so nothing would ever release what it took and the source would sit locked until the lease
    lapsed. The caller releases in that case; see ``common.handler.run_export``.
    """
    return bool((event or {}).get("owner"))


def locked_summary(captured_at: str) -> dict:
    """What an exporter returns when another execution already owns the source.

    A contended run is not a failure: the owner is doing the work. Reporting it as data lets the
    workflow skip the branch deterministically, without depending on how the Lambda integration
    happens to name a Python exception. `exportComplete` is false so that no path can read this as
    a verified snapshot even if the branch were ever rewired.
    """
    return {
        "sourceLocked": True,
        "exportComplete": False,
        "incomplete": 0,
        "ingest_triggered": False,
        "snapshotCapturedAt": captured_at,
    }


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
