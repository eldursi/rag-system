"""The one export handler body, shared by every source (D-50): lease, engine, summary.

Each source's ``handler.lambda_handler`` is only a composition root: it builds its adapter and
ports and calls :func:`run_export`. The deployed handler strings stay per source because the
fitness tests and the Lambda logical IDs pin them; the source the lease protects is the existing
``SOURCE_NAME`` setting, which must match the adapter.
"""
from __future__ import annotations

import json
import logging
import os
from dataclasses import dataclass
from typing import Callable

from .engine import BUDGET_RESERVE_MS, ExactIndex, KbSync, ObjectStore, SourceAdapter, export_summary, run_sync, snapshot_captured_at
from .lease import SourceLocked, lease_source, locked_summary, workflow_will_release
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


def run_export(event, context, build: Callable[[object], Wiring]) -> dict:  # noqa: ANN001 - Lambda shapes
    """Run one export: lease before the first write (F4, D-28/D-70), then the engine, then the
    summary. An event with ``action`` commits or releases the source record instead."""
    import boto3  # lazy import keeps unit tests boto3-free

    session = boto3.session.Session(region_name=os.environ.get("AWS_REGION", "eu-west-1"))  # AGENTS.md rule 1
    # Ticket 49: the sync workflow invokes this same Lambda again to commit or release the source
    # record, so the engine stays its only writer. Neither action builds the wiring or exports.
    # Design 69 adds acquire, exportBatch and summarise (common.protocol); the legacy export below
    # stays until slice 69e removes today's machine.
    if (event or {}).get("action"):
        result = run_action(event, os.environ, lambda table: session.resource("dynamodb").Table(table), build, session)
        log.info("%s %s: %s", os.environ.get("SOURCE_NAME"), event["action"], json.dumps(result))
        return result
    wiring = build(session)
    name = wiring.adapter.name
    if os.environ.get("SOURCE_NAME") != name:
        raise ValueError(f"SOURCE_NAME must be {name!r} for this handler")

    # Taken before the source inventory begins. Step Functions records it only after its own
    # data-source job completes without document failures, so completion time cannot make an
    # old or incomplete snapshot look fresh.
    captured_at = snapshot_captured_at()

    # F4: prove exclusive ownership BEFORE the first mutation, in the process that writes. A
    # contended source is reported as data, not raised: see common.lease.locked_summary.
    try:
        lease, leased_source, lease_owner = lease_source(
            lambda table: session.resource("dynamodb").Table(table),
            os.environ,
            event,
            getattr(context, "aws_request_id", "direct-invoke"),
        )
    except SourceLocked:
        log.warning("%s source is owned by another sync execution; exporting nothing", name)
        return locked_summary(captured_at)
    # A direct invocation has no workflow to release the lease afterwards. Workflow-driven runs
    # are committed or released by the branch AFTER indexing (``action`` above) - releasing here
    # would drop ownership too early.
    release_when_done = lease is not None and not workflow_will_release(event)
    try:
        # The last committed snapshot: recorded as the last good sync of a project that goes
        # stale this run (ticket 07). No control table means no watermark, so it stays unknown.
        last_sync = lease.last_snapshot(leased_source) if lease is not None else ""
        # D-96: the engine starts no new scope when less than the reserve is left of the Lambda's
        # time; the scopes it saved stay saved, and the next run resumes from them.
        remaining = getattr(context, "get_remaining_time_in_millis", None)
        reserve_ms = int(os.environ.get("EXPORT_RESERVE_SECONDS", BUDGET_RESERVE_MS // 1000)) * 1000
        result = run_sync(
            wiring.adapter, wiring.store, wiring.exact, wiring.kb,
            last_sync=last_sync, remaining_ms=remaining, reserve_ms=reserve_ms,
        )
        summary = export_summary(result, captured_at)
        if not result.export_complete:
            # Loud, because the workflow will refuse the watermark and the source will go stale.
            log.error(
                "%s export INCOMPLETE (%s): %s documents preserved but unread, scopes not reached: %s",
                name, summary["incompleteReason"], result.incomplete, list(result.scopes_not_reached),
            )
        log.info("%s export summary: %s", name, json.dumps(summary))
        return summary
    finally:
        if release_when_done:
            lease.release(leased_source, lease_owner)
