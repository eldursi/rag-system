"""Lambda entry point for the nightly attachment-extraction run (EventBridge → this handler).

Composition root: wires the BDA + S3 adapters behind the ports, delegates to the AWS-free
run_extract. BDA_PROFILE_ARN is REQUIRED — read from the console, injected via CDK context,
never invented (working agreement). Missing config fails fast at cold start.
"""
from __future__ import annotations

import json
import logging
import os

from confluence_export.aws_adapters import ConfluenceS3Store
from gitlab_export.aws_adapters import BedrockKbSync

from .aws_adapters import BdaTextExtractor, S3AttachmentCatalog
from .sync import run_extract

log = logging.getLogger()
log.setLevel(logging.INFO)


def lambda_handler(event, context):  # noqa: ANN001 - Lambda signature
    import boto3  # lazy import keeps unit tests boto3-free

    region = os.environ.get("AWS_REGION", "eu-west-1")  # invariant #1
    bucket = os.environ["S3_BUCKET"]
    profile_arn = os.environ["BDA_PROFILE_ARN"]  # required; KeyError = clear cold-start failure
    project_arn = os.environ.get("BDA_PROJECT_ARN") or None
    kb_id = os.environ["KNOWLEDGE_BASE_ID"]
    ds_id = os.environ["DATA_SOURCE_ID"]
    max_per_run = int(os.environ.get("MAX_ATTACHMENTS_PER_RUN", "20"))

    session = boto3.session.Session(region_name=region)
    s3 = session.client("s3")

    # The wall-clock guard (Codex 019f60c8 High #2): the core stops STARTING paid jobs when the
    # remaining Lambda time cannot fit one more, and checkpoints after every success — so a
    # 15-minute Lambda can never lose or repeat paid work regardless of MAX_ATTACHMENTS_PER_RUN.
    time_remaining = None
    if context is not None and hasattr(context, "get_remaining_time_in_millis"):
        time_remaining = lambda: context.get_remaining_time_in_millis() / 1000.0  # noqa: E731

    result = run_extract(
        catalog=S3AttachmentCatalog(s3, bucket),
        extractor=BdaTextExtractor(
            session.client("bedrock-data-automation-runtime"),
            s3,
            bucket=bucket,
            profile_arn=profile_arn,
            project_arn=project_arn,
        ),
        store=ConfluenceS3Store(s3, bucket),
        kb=BedrockKbSync(session.client("bedrock-agent"), kb_id, ds_id),
        max_per_run=max_per_run,
        time_remaining=time_remaining,
    )
    summary = {
        "extracted": result.extracted,
        "unchanged": result.unchanged,
        "no_text": result.no_text,
        "deferred": result.deferred,
        "tombstoned": result.tombstoned,
        "failed": result.failed,
        "ingest_triggered": result.ingest_triggered,
    }
    log.info("attachment extract complete: %s", json.dumps(summary))
    if result.failed:
        # Surface per-attachment failures in metrics/logs without failing the whole run — they
        # retry naturally next night (version unchanged → still pending).
        log.warning("attachment extract had %d failures", len(result.failed))
    return summary
