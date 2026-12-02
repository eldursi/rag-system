"""Commit a successful ingestion and release its source lock atomically."""
from __future__ import annotations

import os

from common.lock import DynamoSourceLock


def commit(request: dict, run: str, job_id: str, lock: DynamoSourceLock) -> dict:
    return lock.commit(request["source"], f"ingest#{run}", request["export"], job_id)


def lambda_handler(event, context):  # pragma: no cover - wiring only
    import boto3

    table = boto3.resource("dynamodb").Table(os.environ["CONTROL_TABLE_NAME"])
    return commit(event["request"], event["run"], event["jobId"],
                  DynamoSourceLock(table, int(os.environ["SOURCE_LOCK_SECONDS"])))
