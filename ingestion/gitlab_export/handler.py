"""Lambda entry point for the nightly GitLab export (EventBridge Scheduler → this handler).

The composition root for ingestion: the ONE place that names boto3 / python-gitlab and wires the
real adapters behind the ports, then delegates to the AWS-free orchestrator (sync.run_sync).
Building clients here has no network side effects; the sync does the I/O.
"""
from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone

from common.lease import SourceLocked, lease_source, locked_summary, workflow_will_release
from common.ports import NoopKbSync  # shared, source-agnostic (slice-cleanup Commit 2)

from .aws_adapters import BedrockKbSync, DynamoExactIndex, S3ObjectStore
from .config import Config
from .gitlab_client import GitLabHttpSource
from .models import SyncResult
from .sync import run_sync

log = logging.getLogger()
log.setLevel(logging.INFO)


def _gitlab_token(secrets_client, secret_arn: str) -> str:
    resp = secrets_client.get_secret_value(SecretId=secret_arn)
    secret = resp.get("SecretString") or ""
    # Allow either a raw token or a JSON blob {"token": "..."}.
    try:
        parsed = json.loads(secret)
        if isinstance(parsed, dict) and "token" in parsed:
            return str(parsed["token"])
    except (ValueError, TypeError):
        pass
    return secret


def snapshot_captured_at(now: datetime | None = None) -> str:
    """UTC source-listing start marker retained until the matching KB job verifies it."""
    captured = now or datetime.now(timezone.utc)
    return captured.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def export_summary(result: SyncResult, captured_at: str) -> dict:
    """The exporter's returned contract, kept pure so the watermark gate is unit-testable.

    ``exportComplete`` is the field the Step Functions branch gates MarkFresh on (F3). The
    snapshot marker is still reported when incomplete - it is the GATE, not a missing field,
    that withholds the watermark, so an incomplete run stays diagnosable in the execution history.
    """
    return {
        "written": result.written,
        "sidecars_written": result.sidecars_written,
        "tombstoned": result.tombstoned,
        "unchanged": result.unchanged,
        "identifiers_written": result.identifiers_written,
        "identifiers_removed": result.identifiers_removed,
        "conflicts": result.conflicts,
        "ingest_triggered": result.ingest_triggered,
        "sourceLocked": False,
        "exportComplete": result.export_complete,
        "incomplete": result.incomplete,
        "snapshotCapturedAt": captured_at,
    }


def lambda_handler(event, context):  # noqa: ANN001 - Lambda signature
    import boto3  # lazy import keeps unit tests boto3-free

    cfg = Config.from_env()
    session = boto3.session.Session(region_name=cfg.region)  # invariant #1: pinned region

    token = _gitlab_token(session.client("secretsmanager"), cfg.gitlab_token_secret_arn)
    gitlab = GitLabHttpSource(
        base_url=cfg.gitlab_base_url,
        token=token,
        allowed_projects=cfg.allowed_projects,
        allowed_path_prefixes=cfg.allowed_path_prefixes,
    )
    store = S3ObjectStore(session.client("s3"), cfg.s3_bucket)
    exact = DynamoExactIndex(session.resource("dynamodb").Table(cfg.exact_table))
    if os.environ.get("TRIGGER_INGESTION", "true").lower() == "false":
        kb = NoopKbSync()
    else:
        kb = BedrockKbSync(session.client("bedrock-agent"), cfg.knowledge_base_id, cfg.data_source_id)

    # This is deliberately taken before the source inventory begins. Step Functions records it
    # only after its own data-source job completes without document failures, so completion time
    # cannot make an old/incomplete snapshot look fresh.
    captured_at = snapshot_captured_at()

    # F4: prove exclusive ownership BEFORE the first mutation. Taking the lease here - in the same
    # process that does the writing - leaves no window between "ownership proven" and "writing
    # starts". A contended source is reported as data, not raised: see common.lease.locked_summary.
    try:
        lease, leased_source, lease_owner = lease_source(
            lambda name: session.resource("dynamodb").Table(name),
            os.environ,
            event,
            getattr(context, "aws_request_id", "direct-invoke"),
        )
    except SourceLocked:
        log.warning("gitlab source is owned by another sync execution; exporting nothing")
        return locked_summary(captured_at)
    # A direct invocation has no workflow to release the lease afterwards, so it must not leave
    # the source locked until the lease lapses. Workflow-driven runs are released by the branch,
    # AFTER indexing - releasing here would drop ownership while the job is still running.
    release_when_done = lease is not None and not workflow_will_release(event)
    try:
        result = run_sync(gitlab=gitlab, store=store, exact=exact, kb=kb)
        summary = export_summary(result, captured_at)
        if not result.export_complete:
            # Loud, because the workflow will refuse the watermark and the source will go stale.
            log.error("gitlab export INCOMPLETE: %s files preserved but unread", result.incomplete)
        log.info("gitlab export sync complete: %s", json.dumps(summary))
        return summary
    finally:
        if release_when_done:
            lease.release(leased_source, lease_owner)
