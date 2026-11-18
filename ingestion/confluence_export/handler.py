"""Lambda entry point for the Confluence export: the composition root that wires the Confluence
adapter. Everything a run does - lease, engine, summary - is the shared
``common.handler.run_export``.
"""
from __future__ import annotations

import json
import os

from common.aws_adapters import S3ObjectStore, kb_sync
from common.engine import snapshot_captured_at
from common.handler import Wiring, run_export

from .adapter import ConfluenceAdapter
from .config import Config
from .confluence_client import ConfluenceHttpSource

# Re-exported: the one snapshot helper lives in common.engine.
__all__ = ["lambda_handler", "snapshot_captured_at"]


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


def _build(session) -> Wiring:
    cfg = Config.from_env()
    email, token = _credentials(session.client("secretsmanager"), cfg.confluence_secret_arn)
    source = ConfluenceHttpSource(
        base_url=cfg.confluence_base_url, email=email, api_token=token, spaces=list(cfg.spaces)
    )
    return Wiring(
        adapter=ConfluenceAdapter(source, cfg.capture_attachments),
        store=S3ObjectStore(session.client("s3"), cfg.s3_bucket),
        exact=None,  # Confluence supplies no exact-index identifiers
        kb=kb_sync(session, os.environ, cfg.knowledge_base_id, cfg.data_source_id),
    )


def lambda_handler(event, context):  # noqa: ANN001 - Lambda signature
    return run_export(event, context, _build)
