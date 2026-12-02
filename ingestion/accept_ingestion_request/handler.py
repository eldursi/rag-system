"""Validate one ingestion request and transfer its source lock."""
from __future__ import annotations

import json
import os

from common.ingestion_request import RequestRejected, parse
from common.lock import DynamoSourceLock, LockLost, SourceLocked


def accept(request: dict, run: str, data_sources: dict[str, str], lock: DynamoSourceLock) -> dict:
    request = parse(request)
    source = request["source"]
    if source not in data_sources:
        raise RequestRejected(f"source {source!r} is not configured")
    try:
        lock.take_over(source, request["owner"], f"ingest#{run}")
    except SourceLocked as exc:
        raise LockLost(str(exc)) from exc
    return {"source": source, "dataSourceId": data_sources[source]}


def lambda_handler(event, context):  # pragma: no cover - wiring only
    import boto3

    table = boto3.resource("dynamodb").Table(os.environ["CONTROL_TABLE_NAME"])
    return accept(event["request"], event["run"], json.loads(os.environ["DATA_SOURCES"]),
                  DynamoSourceLock(table, int(os.environ["SOURCE_LOCK_SECONDS"])))
