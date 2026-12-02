"""Exclusive source ownership for the ingestion sync (F4, ADR-0022, D-265).

Two overlapping executions must never both write, or an older snapshot can overwrite newer
documents in the Corpus bucket. There is 1 ownership record per source (``lock#<source>``):

* ImportSource acquires it as ``import#<execution name>`` through the acceptance Lambda
  (:meth:`DynamoSourceLock.acquire_import`) before its first write. The expiry is the execution start
  plus 12 h plus the 30 min queue handoff, fixed: a retry rewrites nothing. A held record is recovered
  only when its execution has ended and it is safe: an import after its expiry plus the 960 s writer
  allowance (or after its established drain), an index execution once its recorded job (``indexJobId``)
  has ended, or, with no recorded job, once 1 complete Bedrock inspection finds no active job on the
  source's data source. Otherwise the schedule skips; nothing is stopped.
* IndexSource's acceptance moves the same record to ``index#<execution name>`` (:meth:`take_over`),
  records that execution's ARN and fixes the expiry at its start plus 24 h. IndexSource's native
  RecordIndexJob then adds the job id (``indexJobId``) right after StartIngestionJob.
* Finalisation commits (1 transaction: the Last complete sync and the conditional delete of the
  record) or releases conditionally. A run that lost ownership can never mark its source fresh.

Writers: this module, plus ImportSource's native release and MarkDraining (``draining``,
``drainUntil``) and IndexSource's native RecordIndexJob (``indexJobId``), with the release condition of ``contracts/source-record.contract.json``. Attribute
names are deliberately NOT DynamoDB reserved words (`owner` is reserved; `lockOwner` is not).
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from .engine import utc_iso

log = logging.getLogger(__name__)

LOCK_PK_PREFIX = "lock#"
LAST_COMPLETE_SYNC_PK_PREFIX = "source#"
IMPORT_PREFIX = "import#"
INDEX_PREFIX = "index#"
OWNER_ATTR = "lockOwner"
EXECUTION_ATTR = "executionArn"  # the execution that owns the record; the next schedule inspects it
DRAINING_ATTR = "draining"  # set natively by ImportSource's MarkDraining (spec 9.2): owner checks refuse it
DRAIN_UNTIL_ATTR = "drainUntil"  # set with ``draining``: when the drained importer calls have all ended
EXPIRES_ATTR = "lockExpiresAt"
INDEX_JOB_ATTR = "indexJobId"  # set natively by IndexSource's RecordIndexJob after StartIngestionJob
# Step Functions DescribeExecution statuses of an execution that can start no more work.
ENDED = frozenset({"SUCCEEDED", "FAILED", "TIMED_OUT", "ABORTED"})
# ``execution_status`` for DescribeExecution's ExecutionDoesNotExist. It proves an end only after the record's
# expiry (see ``_safe_to_recover``).
EXECUTION_MISSING = "ExecutionDoesNotExist"

_RELEASE_CONDITION = f"{OWNER_ATTR} = :me"
# IndexSource's acceptance (ADR-0022): only from the import that sent the request, or by this execution
# itself (a retry writes the same item). Never a free record or another owner's: the request may then be
# older than the S3 content, and the recovery is a new scheduled import.
_TAKEOVER_CONDITION = f"{OWNER_ATTR} = :import OR {OWNER_ATTR} = :me"


class SourceLocked(Exception):
    """The import that sent the request no longer owns the source. ``take_over`` raises it; nothing
    was written."""


class LockLost(Exception):
    """The source record is not, or no longer, this run's. The importer raises it before the first
    read or at a checkpoint, so nothing more is written. ``commit`` raises it when the record is owned
    by another run, or gone: the transaction is all-or-nothing, so nothing was written. It is
    raised (not returned) so the workflow alerts and fails."""


class CommitSuperseded(Exception):
    """A newer import is already the Last complete sync, so this older one is not recorded. Only a
    replayed indexing request can get here (ADR-0022). Nothing was written; finalisation releases."""


class InspectionFailed(Exception):
    """A Step Functions DescribeExecution or Bedrock ListIngestionJobs inspection did not complete.
    The wiring raises it for service and connection errors only; the schedule then skips."""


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


def _moment(text: str) -> datetime:
    """An ISO-8601 UTC time: a stored expiry, or a Step Functions context time with milliseconds."""
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def last_complete_sync_item(source: str, request: dict, job_id: str, indexed_at: str) -> dict:
    """The Last complete sync for one verified run (contracts/source-record.contract.json).

    ``request`` is the indexing request (``indexRequest`` in contracts/sync-protocol.contract.json).
    Only a complete import may be recorded (F3). ``partial`` is the request's: true while documents
    could not be updated (excluded, or in an unreadable project or space, D-74); the next commit
    without them clears it, because the Put replaces the item."""
    if request.get("importComplete") is not True:
        raise ValueError(f"refusing to record a last complete sync for {source}: the import was not complete")
    if not job_id:
        raise ValueError(f"refusing to record a last complete sync for {source}: no ingestion job id")
    return {
        "pk": f"{LAST_COMPLETE_SYNC_PK_PREFIX}{source}",
        "snapshotCapturedAt": request["snapshotCapturedAt"],
        "indexedAt": indexed_at,
        "jobId": job_id,
        "partial": request["partial"],
    }


class DynamoSourceLock:
    """The ownership record of each source on the control table (``lock#<source>``).

    ``import_seconds``: import ownership from the ImportSource start (12 h + 30 min queue handoff).
    ``index_seconds``: index ownership from the IndexSource start (24 h). ``drain_seconds``: the
    outstanding-importer allowance after an import's expiry (960 s)."""

    def __init__(self, table, *, import_seconds: int = 0, index_seconds: int = 0, drain_seconds: int = 0) -> None:
        self._table = table
        self._import_seconds = import_seconds
        self._index_seconds = index_seconds
        self._drain_seconds = drain_seconds

    def acquire_import(self, source: str, execution: dict, previous_execution, index_job_active, *, now=None) -> bool:
        """Acquire ``source`` for the ImportSource ``execution`` (its context ``Id``, ``Name``,
        ``StartTime``), or return False to skip this schedule. Never waits and never stops anything.

        ``previous_execution(arn)`` returns the DescribeExecution status of the holder's execution, or
        :data:`EXECUTION_MISSING`; ``index_job_active(job_id)`` returns whether the recorded job (or, for
        ``None``, any job on the source's data source) is STARTING, IN_PROGRESS or STOPPING. Either raises
        :class:`InspectionFailed` when it cannot complete; any other error propagates."""
        moment = now or datetime.now(timezone.utc)
        owner = f"{IMPORT_PREFIX}{execution['Name']}"
        held = self.holder(source)
        condition, values = "attribute_not_exists(pk)", {}
        if held:
            if held[OWNER_ATTR] == owner:  # a retry of this execution's own acquisition
                return (held[EXECUTION_ATTR] == execution["Id"] and not held.get(DRAINING_ATTR)
                        and _moment(held[EXPIRES_ATTR]) > moment)
            if not self._safe_to_recover(source, held, moment, previous_execution, index_job_active):
                return False
            # The record must be exactly the one inspected: a concurrent handoff or recovery wins.
            condition = f"{OWNER_ATTR} = :prior AND {EXPIRES_ATTR} = :expiry AND {EXECUTION_ATTR} = :execution"
            values = {":prior": held[OWNER_ATTR], ":expiry": held[EXPIRES_ATTR], ":execution": held[EXECUTION_ATTR]}
            if held.get(DRAINING_ATTR):
                condition += f" AND {DRAINING_ATTR} = :draining AND {DRAIN_UNTIL_ATTR} = :drain"
                values.update({":draining": True, ":drain": held[DRAIN_UNTIL_ATTR]})
            else:
                condition += f" AND attribute_not_exists({DRAINING_ATTR})"
        started = _moment(execution["StartTime"])
        item = {"pk": f"{LOCK_PK_PREFIX}{source}", OWNER_ATTR: owner, EXECUTION_ATTR: execution["Id"],
                EXPIRES_ATTR: utc_iso(started + timedelta(seconds=self._import_seconds)), "acquiredAt": utc_iso(started)}
        try:
            # DynamoDB rejects an empty ExpressionAttributeValues map, so an absent record sends none.
            self._table.put_item(Item=item, ConditionExpression=condition, **({"ExpressionAttributeValues": values} if values else {}))
        except Exception as exc:  # noqa: BLE001 - re-raised unless it is the conditional failure
            if _is_conditional_failure(exc):
                log.info("%s lost the %s acquisition race; skipping this schedule", owner, source)
                return False
            raise
        log.info("%s acquired %s until %s (previous owner %s)", owner, source, item[EXPIRES_ATTR], held.get(OWNER_ATTR))
        return True

    def _safe_to_recover(self, source, held, moment, previous_execution, index_job_active) -> bool:
        prior = held[OWNER_ATTR]
        try:
            status = previous_execution(held[EXECUTION_ATTR])
            # DescribeExecution is eventually consistent, so a missing execution may have just started. Every
            # execution ends by the record's expiry (its timeout), and one deleted 90 days after it closed is
            # past it: https://docs.aws.amazon.com/step-functions/latest/apireference/API_DescribeExecution.html
            if status == EXECUTION_MISSING and moment >= _moment(held[EXPIRES_ATTR]):
                status = "ABORTED"
            if status not in ENDED:
                log.info("%s is still %s; skipping %s this schedule", prior, status, source)
                return False
            if prior.startswith(INDEX_PREFIX):
                active = index_job_active(held.get(INDEX_JOB_ATTR))
                if active:
                    log.info("%s ended but a %s indexing job is active; skipping this schedule", prior, source)
                return not active
        except InspectionFailed:
            log.exception("cannot inspect %s of %s; skipping this schedule", prior, source)
            return False
        if prior.startswith(IMPORT_PREFIX):
            safe_after = (_moment(held[DRAIN_UNTIL_ATTR]) if held.get(DRAINING_ATTR)
                          else _moment(held[EXPIRES_ATTR]) + timedelta(seconds=self._drain_seconds))
            if moment < safe_after:
                log.info("%s may still have importer calls until %s; skipping %s", prior, utc_iso(safe_after), source)
                return False
            return True
        raise ValueError(f"unknown {source} owner {prior!r}")

    def take_over(self, source: str, import_id: str, execution: dict, *, now: datetime | None = None) -> str:
        """Move the record from ``import#<import_id>`` to ``index#<execution Name>`` in 1 conditional
        write, or raise :class:`SourceLocked` and write nothing. The expiry is the IndexSource start
        plus ``index_seconds``, so a retry writes the same item. Returns the expiry. ``now`` is only
        logged: no clock decides ownership here."""
        owner = f"{INDEX_PREFIX}{execution['Name']}"
        import_owner = f"{IMPORT_PREFIX}{import_id}"
        started = _moment(execution["StartTime"])
        expires_at = utc_iso(started + timedelta(seconds=self._index_seconds))
        try:
            self._table.put_item(
                Item={"pk": f"{LOCK_PK_PREFIX}{source}", OWNER_ATTR: owner, EXECUTION_ATTR: execution["Id"],
                      EXPIRES_ATTR: expires_at, "acquiredAt": utc_iso(started)},
                ConditionExpression=_TAKEOVER_CONDITION,
                ExpressionAttributeValues={":me": owner, ":import": import_owner},
            )
        except Exception as exc:  # noqa: BLE001 - re-raised unless it is the conditional failure
            if _is_conditional_failure(exc):
                raise SourceLocked(f"{import_owner} no longer owns {source}; {owner} cannot take it over") from exc
            raise
        log.info("%s took over %s from %s until %s (at %s)", owner, source, import_owner, expires_at,
                 utc_iso(now or datetime.now(timezone.utc)))
        return expires_at

    def commit(self, source: str, owner: str, request: dict, job_id: str, now: datetime | None = None) -> dict:
        """Record the last complete sync and release the record in one transaction, only while ``owner``
        still holds it. Raises :class:`LockLost` (nothing written) otherwise.

        A retry of a commit that already landed finds its own job id on the last complete sync and
        returns without writing. Returns the item written."""
        item = last_complete_sync_item(source, request, job_id, utc_iso(now or datetime.now(timezone.utc)))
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
                raise CommitSuperseded(f"a newer {source} import is already the last complete sync") from exc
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
        engine records it as the last good sync of a project that goes unreadable."""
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
