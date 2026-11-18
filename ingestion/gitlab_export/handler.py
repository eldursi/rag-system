"""Lambda entry point for the GitLab export: the composition root that wires the GitLab adapter.

Everything a run does - lease, engine, summary - is the shared ``common.handler.run_export``.
Building clients here has no network side effects except reading the token secret.
"""
from __future__ import annotations

import json
import os

from common.aws_adapters import S3ObjectStore, kb_sync
from common.engine import export_summary, snapshot_captured_at
from common.handler import Wiring, run_export

from .adapter import GitLabAdapter
from .aws_adapters import DynamoExactIndex
from .config import Config
from .gitlab_client import GitLabHttpSource

# Re-exported: the one summary and snapshot helper live in common.engine.
__all__ = ["export_summary", "lambda_handler", "snapshot_captured_at"]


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


def _build(session) -> Wiring:
    cfg = Config.from_env()
    token = _gitlab_token(session.client("secretsmanager"), cfg.gitlab_token_secret_arn)
    source = GitLabHttpSource(
        base_url=cfg.gitlab_base_url,
        token=token,
        allowed_projects=cfg.allowed_projects,
        allowed_path_prefixes=cfg.allowed_path_prefixes,
    )
    return Wiring(
        adapter=GitLabAdapter(source),
        store=S3ObjectStore(session.client("s3"), cfg.s3_bucket),
        exact=DynamoExactIndex(session.resource("dynamodb").Table(cfg.exact_table)),
        kb=kb_sync(session, os.environ, cfg.knowledge_base_id, cfg.data_source_id),
    )


def lambda_handler(event, context):  # noqa: ANN001 - Lambda signature
    return run_export(event, context, _build)
