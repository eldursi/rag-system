"""The one export handler body, shared by every source (D-50): the sync protocol actions.

Each source's ``handler.lambda_handler`` is only a composition root: it builds its adapter and
ports and calls :func:`run_export`. The deployed handler strings stay per source because the
fitness tests and the Lambda logical IDs pin them; the source the lock protects is the existing
``SOURCE_NAME`` setting, which must match the event's ``source``.
"""
from __future__ import annotations

import json
import logging
import os
from dataclasses import dataclass
from typing import Callable

from .engine import ExactIndex, KbSync, ObjectStore, SourceAdapter
from .protocol import run_action

log = logging.getLogger()
log.setLevel(logging.INFO)


@dataclass(frozen=True)
class Wiring:
    """What a source's composition root builds: its adapter and the engine's ports."""

    adapter: SourceAdapter
    store: ObjectStore
    exact: ExactIndex | None
    kb: KbSync


def run_export(event, context, build: Callable[..., Wiring]) -> dict:  # noqa: ANN001 - Lambda shapes
    """Run 1 sync protocol action (design 69, ``common.protocol``). ExportAll and IngestAll always
    send ``action``; slice 69e removed the old whole-source export that ran without one (D-133)."""
    import boto3  # lazy import keeps unit tests boto3-free

    session = boto3.session.Session(region_name=os.environ.get("AWS_REGION", "eu-west-1"))  # AGENTS.md rule 1
    if not (event or {}).get("action"):
        raise ValueError("an exporter event needs an action (acquire, exportBatch, summarise, release, commit)")
    result = run_action(event, os.environ, lambda table: session.resource("dynamodb").Table(table), build, session)
    log.info("%s %s: %s", os.environ.get("SOURCE_NAME"), event["action"], json.dumps(result))
    return result
