"""Lambda entry point for the nightly Confluence export (EventBridge → this handler).

Composition root: names boto3 + urllib adapters, delegates to the AWS-free sync.run_sync.
Reuses the GitLab package's live-proven S3ObjectStore and BedrockKbSync adapters — one S3/KB
behavior for both exporters.
"""
from __future__ import annotations

import json
import logging
import os

from gitlab_export.aws_adapters import BedrockKbSync

from .aws_adapters import ConfluenceS3Store
from .confluence_client import ConfluenceHttpSource
from .sync import run_sync

log = logging.getLogger()
log.setLevel(logging.INFO)


class _NoopKbSync:
    """KbSync stand-in when the Step Functions sync workflow owns StartIngestionJob."""

    def start_ingest(self) -> None:
        return None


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


def lambda_handler(event, context):  # noqa: ANN001 - Lambda signature
    import boto3  # lazy import keeps unit tests boto3-free

    region = os.environ.get("AWS_REGION", "eu-west-1")  # invariant #1
    spaces = [s.strip() for s in os.environ.get("CONFLUENCE_SPACES", "").split(",") if s.strip()]
    base_url = os.environ["CONFLUENCE_BASE_URL"]
    secret_arn = os.environ["CONFLUENCE_SECRET_ARN"]
    bucket = os.environ["S3_BUCKET"]
    kb_id = os.environ["KNOWLEDGE_BASE_ID"]
    ds_id = os.environ["DATA_SOURCE_ID"]

    session = boto3.session.Session(region_name=region)
    email, token = _credentials(session.client("secretsmanager"), secret_arn)

    source = ConfluenceHttpSource(base_url=base_url, email=email, api_token=token, spaces=spaces)
    store = ConfluenceS3Store(session.client("s3"), bucket)
    # TRIGGER_INGESTION=false → the Step Functions sync workflow owns StartIngestionJob.
    if os.environ.get("TRIGGER_INGESTION", "true").lower() == "false":
        kb = _NoopKbSync()
    else:
        kb = BedrockKbSync(session.client("bedrock-agent"), kb_id, ds_id)

    result = run_sync(source=source, store=store, kb=kb)
    summary = {
        "written": result.written,
        "sidecars_written": result.sidecars_written,
        "attachments_written": result.attachments_written,
        "tombstoned": result.tombstoned,
        "unchanged": result.unchanged,
        "skipped_attachments": len(result.skipped_attachments),
        "ingest_triggered": result.ingest_triggered,
    }
    log.info("confluence export complete: %s", json.dumps(summary))
    return summary
