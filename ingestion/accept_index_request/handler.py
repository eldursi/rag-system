"""The acceptance Lambda (D-265): ImportSource's scheduled acquisition and IndexSource's acceptance.

``{"action": "acquireImport", "source", "execution"}`` acquires a source for 1 ImportSource execution or
answers ``{"acquired": false}`` (skip). ``{"action": "acceptIndexRequest", "request", "execution"}``
checks the indexing request and moves the import's ownership record to the IndexSource execution.
``execution`` is the Step Functions context object ``$$.Execution`` (``Id``, ``Name``, ``StartTime``).
"""
from __future__ import annotations

import json
import os

from common.index_request import RequestRejected, parse
from common.inspection import bedrock_has_active_job, execution_status
from common.lock import DynamoSourceLock, LockLost, SourceLocked


def accept(event: dict, data_sources: dict[str, str], lock: DynamoSourceLock, *, now=None) -> dict:
    request = parse(event["request"])
    source = request["source"]
    if source not in data_sources:
        raise RequestRejected(f"source {source!r} is not configured")
    try:
        lock.take_over(source, request["importId"], event["execution"], now=now)
    except SourceLocked as exc:
        raise LockLost(str(exc)) from exc
    return {"source": source, "dataSourceId": data_sources[source]}


def acquire(event: dict, data_sources: dict[str, str], lock: DynamoSourceLock, previous_execution, active_job, *, now=None) -> dict:
    """``previous_execution(arn)`` returns a DescribeExecution status; ``active_job(data_source_id, job_id)``
    returns whether that recorded job (or, for ``None``, any job of that data source) is active. Both raise
    InspectionFailed when they cannot complete (``execution_status``, ``bedrock_has_active_job``)."""
    source = event["source"]
    if source not in data_sources:
        raise ValueError(f"source {source!r} is not configured")
    acquired = lock.acquire_import(source, event["execution"], previous_execution,
                                   lambda job_id: active_job(data_sources[source], job_id), now=now)
    return {"acquired": acquired}


def lambda_handler(event, context):  # pragma: no cover - wiring only
    import boto3

    env = os.environ
    data_sources = json.loads(env["DATA_SOURCES"])
    lock = DynamoSourceLock(
        boto3.resource("dynamodb").Table(env["SYSTEM_STATE_TABLE_NAME"]), import_seconds=int(env["IMPORT_OWNERSHIP_SECONDS"]),
        index_seconds=int(env["INDEX_OWNERSHIP_SECONDS"]), drain_seconds=int(env["DRAIN_SECONDS"]),
    )
    if event.get("action") == "acceptIndexRequest":
        return accept(event, data_sources, lock)
    if event.get("action") == "acquireImport":
        sfn, bedrock = boto3.client("stepfunctions"), boto3.client("bedrock-agent")
        return acquire(event, data_sources, lock, lambda arn: execution_status(sfn, arn),
                       lambda data_source, job_id: bedrock_has_active_job(bedrock, env["KNOWLEDGE_BASE_ID"], data_source, job_id))
    raise ValueError(f"unknown action {event.get('action')!r}")
