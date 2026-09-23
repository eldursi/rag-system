"""Lambda entry point for the nightly Confluence export (EventBridge → this handler).

Composition root: names boto3 + urllib adapters, delegates to the AWS-free sync.run_sync.
Reuses the GitLab package's live-proven S3ObjectStore and BedrockKbSync adapters - one S3/KB
behavior for both exporters.
"""
from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone

from common.lease import SourceLocked, lease_source, locked_summary, workflow_will_release
from common.ports import NoopKbSync  # shared, source-agnostic (slice-cleanup Commit 2)
from gitlab_export.aws_adapters import BedrockKbSync

from .aws_adapters import ConfluenceS3Store
from .config import Config
from .confluence_client import ConfluenceHttpSource
from .sync import run_sync

log = logging.getLogger()
log.setLevel(logging.INFO)


def _credentials(secrets_client, secret_arn: str) -> tuple[str, str]:
    """The secret is a JSON blob {"email": "...", "token": "..."} (Confluence Cloud Basic auth)."""
    resp = secrets_client.get_secret_value(SecretId=secret_arn)
    raw = resp.get("SecretString") or "{}"
    parsed = json.loads(raw)
    email = str(parsed.get("email", ""))
    token = str(parsed.get("token", ""))
    if not email or not token:
        raise RuntimeError("Confluence secret must contain both 'email' and 'token'")
    return email, token


def snapshot_captured_at(now: datetime | None = None) -> str:
    """UTC source-listing start marker retained until the matching KB job verifies it."""
    captured = now or datetime.now(timezone.utc)
    return captured.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def lambda_handler(event, context):  # noqa: ANN001 - Lambda signature
    import boto3  # lazy import keeps unit tests boto3-free

    cfg = Config.from_env()
    session = boto3.session.Session(region_name=cfg.region)  # invariant #1: pinned region
    email, token = _credentials(session.client("secretsmanager"), cfg.confluence_secret_arn)

    source = ConfluenceHttpSource(
        base_url=cfg.confluence_base_url, email=email, api_token=token, spaces=list(cfg.spaces)
    )
    store = ConfluenceS3Store(session.client("s3"), cfg.s3_bucket)
    # TRIGGER_INGESTION=false → the Step Functions sync workflow owns StartIngestionJob.
    if os.environ.get("TRIGGER_INGESTION", "true").lower() == "false":
        kb = NoopKbSync()
    else:
        kb = BedrockKbSync(session.client("bedrock-agent"), cfg.knowledge_base_id, cfg.data_source_id)

    captured_at = snapshot_captured_at()

    # F4: exclusive source ownership, taken before the first mutation (see gitlab_export.handler).
    try:
        lease, leased_source, lease_owner = lease_source(
            lambda name: session.resource("dynamodb").Table(name),
            os.environ,
            event,
            getattr(context, "aws_request_id", "direct-invoke"),
        )
    except SourceLocked:
        log.warning("confluence source is owned by another sync execution; exporting nothing")
        return locked_summary(captured_at)
    # A direct invocation has no workflow to release the lease afterwards, so it must not leave
    # the source locked until the lease lapses. Workflow-driven runs are released by the branch,
    # AFTER indexing - releasing here would drop ownership while the job is still running.
    release_when_done = lease is not None and not workflow_will_release(event)
    try:
        result = run_sync(
            source=source, store=store, kb=kb, capture_attachments=cfg.capture_attachments
        )
        summary = {
            "written": result.written,
            "sidecars_written": result.sidecars_written,
            "attachments_written": result.attachments_written,
            "tombstoned": result.tombstoned,
            "unchanged": result.unchanged,
            "skipped_attachments": len(result.skipped_attachments),
            "ingest_triggered": result.ingest_triggered,
            # The Confluence listing is all-or-nothing: list_pages() raises rather than returning a
            # partial corpus, so a run that reaches here read everything it listed. Reported anyway
            # so every branch of the sync workflow gates its watermark on the same field (F3).
            "sourceLocked": False,
            "exportComplete": True,
            "incomplete": 0,
            "snapshotCapturedAt": captured_at,
        }
        log.info("confluence export complete: %s", json.dumps(summary))
        return summary
    finally:
        if release_when_done:
            lease.release(leased_source, lease_owner)
