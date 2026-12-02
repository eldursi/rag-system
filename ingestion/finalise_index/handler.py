"""Finalise 1 IndexSource execution (D-265, plan section 2): every final indexing outcome comes here.

The event names exactly 1 result: ``job`` (GetIngestionJob's ``IngestionJob`` after it reached
COMPLETE, FAILED or STOPPED), ``startError`` (the error name StartIngestionJob ended with), or
``statusError`` (the error name GetIngestionJob ended with). Ownership is released only when that is safe;
an uncertain result keeps it for the next scheduled inspection. A clean job after a complete import
commits the Last complete sync and releases in 1 transaction; the freshness metric follows, best effort.
"""
from __future__ import annotations

import json
import logging
import os

from common.index_request import parse
from common.inspection import bedrock_has_active_job
from common.lock import INDEX_PREFIX, CommitSuperseded, DynamoSourceLock, InspectionFailed

log = logging.getLogger()
log.setLevel(logging.INFO)

# StartIngestionJob answers that prove no job was started. The capacity errors arrive here only after
# IndexSource's native retries ran out. Any other start error (a timeout, a 5xx) is uncertain.
DEFINITIVE_START_ERRORS = frozenset(f"BedrockAgent.{name}" for name in (
    "ValidationException", "AccessDeniedException", "ResourceNotFoundException",
    "ConflictException", "ServiceQuotaExceededException", "ThrottlingException",
))
ENDED_JOB_STATUSES = frozenset({"COMPLETE", "FAILED", "STOPPED"})


def finalise(event: dict, lock: DynamoSourceLock, cloudwatch, active_job, *, metric_namespace: str, metric_name: str) -> dict:
    """``active_job(source)`` returns whether the source's data source has an active ingestion job, or
    raises InspectionFailed. Raises LockLost when a commit finds another owner (nothing written)."""
    request = parse(event["request"])
    source, owner = request["source"], f"{INDEX_PREFIX}{event['execution']['Name']}"
    results = [key for key in ("job", "startError", "statusError") if key in event]
    if len(results) != 1:
        raise ValueError(f"a finalisation names exactly 1 of job, startError, statusError; got {results}")

    def outcome(status: str, reason: str) -> dict:
        if status == "released":
            lock.release(source, owner)
        log.info("%s %s %s: %s", owner, status, source, reason)
        return {"status": status, "reason": reason, "freshnessUpdated": False}

    if "statusError" in event:
        return outcome("retained", "unreadableStatus")
    if "startError" in event:
        if event["startError"] not in DEFINITIVE_START_ERRORS:
            return outcome("retained", "uncertainStart")
        try:
            if active_job(source):
                return outcome("retained", "activeJob")
        except InspectionFailed:
            log.exception("cannot inspect the %s data source; keeping ownership for the next schedule", source)
            return outcome("retained", "inspectionFailed")
        return outcome("released", "startRejected")

    job = event["job"]
    if job.get("Status") not in ENDED_JOB_STATUSES:
        raise ValueError(f"job {job.get('IngestionJobId')} has not ended: {job.get('Status')!r}")
    if job["Status"] != "COMPLETE":
        return outcome("released", "jobFailed")
    if job.get("Statistics", {}).get("NumberOfDocumentsFailed") != 0:
        return outcome("released", "documentsFailed")
    if not request["importComplete"]:
        return outcome("released", "importIncomplete")
    try:
        lock.commit(source, owner, request, job["IngestionJobId"])
    except CommitSuperseded:
        lock.release(source, owner)
        log.info("%s: a newer %s import is already recorded; released", owner, source)
        return {"status": "superseded", "freshnessUpdated": False}
    return {"status": "indexed", "freshnessUpdated": True,
            "metricPublished": publish_freshness(cloudwatch, metric_namespace, metric_name, source)}


def publish_freshness(cloudwatch, namespace: str, name: str, source: str) -> bool:
    """The freshness heartbeat, after the commit (plan section 4). The commit already decided the
    result, so a failure here is logged as a monitoring failure and changes nothing else."""
    try:
        cloudwatch.put_metric_data(Namespace=namespace, MetricData=[{
            "MetricName": name, "Dimensions": [{"Name": "Source", "Value": source}], "Value": 1, "Unit": "Count"}])
    except Exception:  # noqa: BLE001 - any monitoring failure must leave the committed result standing
        log.exception("RAG_SYNC_METRIC_FAILED %s: the last complete sync is committed; the %s metric is not", source, name)
        return False
    return True


def lambda_handler(event, context):  # pragma: no cover - wiring only
    import boto3
    from botocore.config import Config

    env = os.environ
    data_sources = json.loads(env["DATA_SOURCES"])
    bedrock = boto3.client("bedrock-agent")
    # Bounded: 2 attempts with short timeouts, well inside the Lambda timeout.
    cloudwatch = boto3.client("cloudwatch", config=Config(connect_timeout=2, read_timeout=3,
                                                          retries={"total_max_attempts": 2, "mode": "standard"}))
    lock = DynamoSourceLock(boto3.resource("dynamodb").Table(env["SYSTEM_STATE_TABLE_NAME"]))
    return finalise(event, lock, cloudwatch,
                    lambda source: bedrock_has_active_job(bedrock, env["KNOWLEDGE_BASE_ID"], data_sources[source]),
                    metric_namespace=env["METRIC_NAMESPACE"], metric_name=env["METRIC_NAME"])
