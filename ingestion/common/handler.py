"""The one importer handler body, shared by every source: 1 bounded batch of 1 project or space (spec 2.2).

Each source's ``handler.lambda_handler`` is only a wiring file: it builds its adapter and ports and
calls :func:`run_import`. The event is ``{source, projectOrSpace, owner}`` from 1 ImportSource child.
Each worker paces its requests at ``REQUESTS_PER_MINUTE / CONCURRENCY`` (spec 3.4): no shared limiter.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Callable

from .engine import ObjectStore, SourceAdapter
from .lock import DynamoSourceLock
from .retry import RetryPolicy
from .checkpoint_store import CheckpointStore
from .import_worker import TIME_MARGIN_MS, import_batch


@dataclass(frozen=True)
class Wiring:
    """What a source's wiring file builds: its adapter and the engine's ports."""

    adapter: SourceAdapter
    store: ObjectStore


def worker_retry(env, context) -> RetryPolicy:
    """The rate-limited policy of 1 project_or_space call. A ``Retry-After`` longer than the call can sleep
    before its time margin becomes ``WaitRequired``."""
    rate = float(env["REQUESTS_PER_MINUTE"]) / int(env.get("CONCURRENCY", "1"))
    return RetryPolicy(
        calls_per_minute=rate,
        sleep_budget=lambda: (context.get_remaining_time_in_millis() - TIME_MARGIN_MS) / 1000,
    )


def run_import(event, context, build: Callable[..., Wiring]) -> dict:  # noqa: ANN001 - Lambda shapes
    import boto3  # lazy import keeps unit tests boto3-free

    env = os.environ
    session = boto3.session.Session(region_name=env.get("AWS_REGION", "eu-west-1"))  # AGENTS.md rule 1
    source = env["SOURCE_NAME"]
    retry = worker_retry(env, context)
    wiring = build(session, retry)
    lock = DynamoSourceLock(session.resource("dynamodb").Table(env["SYSTEM_STATE_TABLE_NAME"]))
    checkpoints = CheckpointStore(session.client("s3"), env["S3_BUCKET"], source)
    return import_batch(event, context, source, wiring, lock, checkpoints, last_sync=lock.last_snapshot(source), retry=retry)
