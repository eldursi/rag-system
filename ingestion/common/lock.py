"""Exclusive source ownership for the ingestion sync (F4).

Two overlapping executions must never both write, or an older snapshot can overwrite newer
documents in the Corpus bucket. There is 1 lock item per source, and each workflow takes its own lock on it and releases it:

* ExportAll takes an ``export#<run>`` lock (the ``acquire`` action) before its first write.
  ``exportBatch`` re-reads the lock before its first read and at every checkpoint (``LockLost``).
  A usable export keeps the lock and sends its ingestion request; a failed or interrupted one releases it.
* IngestSource takes it over as ``ingest#<run>`` (the ``takeover`` action, ADR-0022) before it starts the
  job; the commit removes it in the same transaction as the last complete sync, so a run that lost
  ownership can never mark its source fresh.
* Expiry is safe by construction rather than by timing luck: the lock (``SOURCE_LOCK``, 25 h)
  outlives each machine's 24 h timeout plus the queue handoff plus 1 exporter call, so a lapsed lock
  proves the holder has stopped, not merely slowed down.

One writer: this module is the only writer of the source record - the lock
(`lock#<source>`) and the Last complete sync (`source#<source>`). The sync machines write no
DynamoDB item; they invoke the exporter Lambda with `action` set (see common.protocol):

* `commit` after a COMPLETE job with zero document failures and a complete export: ONE
  TransactWriteItems puts the last complete sync and deletes the lock on the condition that this run
  still owns it. There is no separate ConditionCheck on the lock, because DynamoDB refuses two
  actions on one item in a transaction; the conditional Delete is the ownership check.
* `release` on every other path: delete the lock only if still owned. Lock expiry stays the
  backstop.

The item shape is pinned by contracts/source-record.contract.json, which the TypeScript reader
(src/implementations/dynamo/dynamo-freshness-gate.ts) tests too. Attribute names are deliberately NOT
DynamoDB reserved words (`owner` is reserved; `lockOwner` is not), so the expressions stay
readable without attribute-name aliases.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from .engine import utc_iso

log = logging.getLogger(__name__)

LOCK_PK_PREFIX = "lock#"
LAST_COMPLETE_SYNC_PK_PREFIX = "source#"
OWNER_ATTR = "lockOwner"
EXPIRES_ATTR = "lockExpiresAt"

_RELEASE_CONDITION = f"{OWNER_ATTR} = :me"
# Free when nobody holds it, the holder's lock has lapsed, or this owner already holds it. The
# "or own" clause makes a retried `acquire` succeed. It is safe because each exporter runs with
# reserved concurrency 1: a retry can never run beside the first call, and `acquire` writes no S3
# object.
_ACQUIRE_CONDITION = f"attribute_not_exists(pk) OR {EXPIRES_ATTR} <= :now OR {_RELEASE_CONDITION}"
# IngestSource's takeover (ADR-0022): only from the export that sent the request, or by this run itself (a
# retry). Never a free or expired lock: then the request may be older than the S3 content (review
# 2026-12-02), and the recovery is a new export. The owner becomes ``ingest#<run>``, so a 2nd run for the
# same export is refused.
_TAKEOVER_CONDITION = f"{OWNER_ATTR} = :export OR {OWNER_ATTR} = :me"


class SourceLocked(Exception):
    """Another live execution owns this source. The caller must not export or index it.

    Deliberately NOT used as a Step Functions catch selector. AWS documents that unhandled Lambda
    errors "were historically reported only as `Lambda.Unknown`", so matching a Python exception
    class name in `ErrorEquals` is runtime-dependent. The `acquire` action therefore catches this
    and RETURNS `{acquired: false, heldBy}`, which the machines branch on with a Choice.
    """


class LockLost(Exception):
    """The source lock is not, or no longer, this run's. ``exportBatch`` raises it before the first
    read or at a checkpoint, so nothing more is written. ``commit`` raises it when the lock is owned
    by another run, or gone: the transaction is all-or-nothing, so nothing was written. It is
    raised (not returned) so the workflow alerts and fails."""


class CommitSuperseded(Exception):
    """A newer export is already the Last complete sync, so this older one is not recorded. Only a
    replayed ingestion request can get here (ADR-0022). Nothing was written; the workflow releases
    the lock and ends without an alert."""


def _is_conditional_failure(exc: Exception) -> bool:
    response = getattr(exc, "response", None)
    if not isinstance(response, dict):
        return False
    return response.get("Error", {}).get("Code") == "ConditionalCheckFailedException"


def _is_ownership_cancellation(exc: Exception) -> bool:
    """A cancelled transaction whose reason is a failed condition (the lock Delete's).
    botocore merges the modeled error members (`CancellationReasons`) into the top level of
    `exc.response` (botocore/endpoint.py `_add_modeled_error_fields`, checked 2026-11-18)."""
    response = getattr(exc, "response", None)
    if not isinstance(response, dict) or response.get("Error", {}).get("Code") != "TransactionCanceledException":
        return False
    return any(r.get("Code") == "ConditionalCheckFailed" for r in response.get("CancellationReasons") or [])


def last_complete_sync_item(source: str, export: dict, job_id: str, indexed_at: str) -> dict:
    """The Last complete sync for one verified run (contracts/source-record.contract.json).

    ``export`` is the summary the ``summarise`` action returned (``common.protocol``). Only a complete
    export may be recorded (F3). ``partial`` is true while documents could not be updated
    (held back, or in a stale project or space); the next commit with neither
    clears it, because the Put replaces the item."""
    if export.get("exportComplete") is not True:
        raise ValueError(f"refusing to record a last complete sync for {source}: the export was not complete")
    if not job_id:
        raise ValueError(f"refusing to record a last complete sync for {source}: no ingestion job id")
    return {
        "pk": f"{LAST_COMPLETE_SYNC_PK_PREFIX}{source}",
        "snapshotCapturedAt": export["snapshotCapturedAt"],
        "indexedAt": indexed_at,
        "jobId": job_id,
        "partial": export["heldBack"] > 0 or export["stale"] > 0,
    }


class DynamoSourceLock:
    """Locks one source at a time on the control table (``lock#<source>``)."""

    def __init__(self, table, lock_seconds: int) -> None:
        self._table = table
        self._lock_seconds = lock_seconds

    def acquire(self, source: str, owner: str, now: datetime | None = None) -> str:
        """Take exclusive ownership of ``source``, or raise :class:`SourceLocked`.

        Returns the lock expiry, which the caller may log. Any error that is NOT a conditional
        check failure propagates unchanged: an unavailable control table is an outage, not a
        licence to export without ownership. A lock that ``owner`` already holds is taken again
        (a retried ``acquire``).
        """
        moment = now or datetime.now(timezone.utc)
        expires_at = utc_iso(moment + timedelta(seconds=self._lock_seconds))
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
        log.info("acquired %s lock for %s until %s", source, owner, expires_at)
        return expires_at

    def take_over(self, source: str, export_owner: str, owner: str, now: datetime | None = None) -> str:
        """Move the lock from ``export_owner`` to ``owner`` and renew its expiry, in 1 conditional
        write, or raise :class:`SourceLocked`. A retry by ``owner`` succeeds."""
        moment = now or datetime.now(timezone.utc)
        expires_at = utc_iso(moment + timedelta(seconds=self._lock_seconds))
        try:
            self._table.put_item(
                Item={"pk": f"{LOCK_PK_PREFIX}{source}", OWNER_ATTR: owner, EXPIRES_ATTR: expires_at, "acquiredAt": utc_iso(moment)},
                ConditionExpression=_TAKEOVER_CONDITION,
                ExpressionAttributeValues={":me": owner, ":export": export_owner},
            )
        except Exception as exc:  # noqa: BLE001 - re-raised unless it is the conditional failure
            if _is_conditional_failure(exc):
                raise SourceLocked(f"{export_owner} no longer holds the {source} lock (free, expired or another run's); {owner} cannot take it over") from exc
            raise
        log.info("%s took over the %s lock from %s until %s", owner, source, export_owner, expires_at)
        return expires_at

    def commit(self, source: str, owner: str, export: dict, job_id: str, now: datetime | None = None) -> dict:
        """Record the last complete sync and release the lock in one transaction, only while ``owner``
        still holds the lock. Raises :class:`LockLost` (nothing written) otherwise.

        A retry of a commit that already landed finds its own job id on the last complete sync and
        returns without writing. Returns the item written."""
        item = last_complete_sync_item(source, export, job_id, utc_iso(now or datetime.now(timezone.utc)))
        table_name = self._table.name
        # Plain Python values are correct here, NOT AttributeValue maps: the table comes from
        # `session.resource("dynamodb").Table(...)`, and boto3 registers its serializer on that
        # resource's `meta.client` for every DynamoDB operation (boto3/dynamodb/transform.py,
        # DynamoDBHighLevelResource). Pre-serialising with TypeSerializer would serialise twice.
        # A bare `boto3.client("dynamodb")` would need the maps.
        try:
            self._table.meta.client.transact_write_items(
                TransactItems=[
                    {
                        "Put": {
                            "TableName": table_name,
                            "Item": item,
                            # The Last complete sync only moves forward (ADR-0022).
                            "ConditionExpression": "attribute_not_exists(pk) OR snapshotCapturedAt <= :captured",
                            "ExpressionAttributeValues": {":captured": item["snapshotCapturedAt"]},
                        }
                    },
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
        except Exception as exc:  # noqa: BLE001 - re-raised unless the lock Delete's condition failed
            if not _is_ownership_cancellation(exc):
                raise
            if exc.response["CancellationReasons"][0].get("Code") == "ConditionalCheckFailed":
                raise CommitSuperseded(f"a newer {source} export is already the last complete sync") from exc
            # A retry is only ours while no other run holds the lock (review 2026-11-18): a
            # delayed retry after a new run acquired it must not report the old commit as fresh.
            lock = self._table.get_item(Key={"pk": f"{LOCK_PK_PREFIX}{source}"}, ConsistentRead=True).get("Item")
            current = self._table.get_item(Key={"pk": item["pk"]}, ConsistentRead=True).get("Item")
            if (not lock or lock.get(OWNER_ATTR) == owner) and current and current.get("jobId") == job_id:
                log.info("%s last complete sync for job %s was already committed", source, job_id)
                return current
            raise LockLost(f"{owner} no longer owns the {source} lock; last complete sync not recorded") from exc
        log.info("committed %s last complete sync for job %s (partial=%s)", source, job_id, item["partial"])
        return item

    def holder(self, source: str) -> dict:
        """The lock item of ``source`` as it is now (strongly consistent), or {} when free."""
        return self._table.get_item(Key={"pk": f"{LOCK_PK_PREFIX}{source}"}, ConsistentRead=True).get("Item") or {}

    def last_snapshot(self, source: str) -> str:
        """The Last complete sync's ``snapshotCapturedAt``, or "" before the first commit. The
        engine records it as the last good sync of a project that goes stale."""
        item = self._table.get_item(Key={"pk": f"{LAST_COMPLETE_SYNC_PK_PREFIX}{source}"}, ConsistentRead=True).get("Item")
        return (item or {}).get("snapshotCapturedAt", "")

    def release(self, source: str, owner: str) -> None:
        """Give up ownership. Losing the lock to a new owner is not an error - it means this
        execution had already expired, and taking the incumbent's lock away would be the bug."""
        try:
            self._table.delete_item(
                Key={"pk": f"{LOCK_PK_PREFIX}{source}"},
                ConditionExpression=_RELEASE_CONDITION,
                ExpressionAttributeValues={":me": owner},
            )
        except Exception as exc:  # noqa: BLE001
            if _is_conditional_failure(exc):
                log.warning("lock for %s was no longer owned by %s; leaving it alone", source, owner)
                return
            raise


def settle_source(table_factory, env, event) -> dict:
    """The exporter's ``release`` (``commit`` belongs to ``sync_ingest``, ADR-0022).

    The source comes from this Lambda's own ``SOURCE_NAME``, never from the event, so a branch can
    only settle its own source. ``owner`` is the execution name the lock was taken for.
    """
    action = event["action"]
    source = env.get("SOURCE_NAME", "")
    table_name = env.get("CONTROL_TABLE_NAME")
    owner = event.get("owner")
    if not source or not table_name or not owner:
        raise ValueError(f"{action} needs SOURCE_NAME, CONTROL_TABLE_NAME and the lock owner")
    # The lock duration only matters when acquiring; commit and release never take a lock.
    lock = DynamoSourceLock(table_factory(table_name), lock_seconds=0)
    if action == "release":
        lock.release(source, owner)
        return {"released": True}
    raise ValueError(f"unknown source-record action {action!r}")
