"""Environment-driven config for the Confluence export Lambda. Fail fast at cold start on a
missing REQUIRED var rather than mid-run (mirrors gitlab_export/config.py's discipline, itself
mirroring compose.ts's ``required`` discipline on the TS side).

``CONFLUENCE_SPACES`` is deliberately left OPTIONAL here (defaults empty): the actual
"at least one space" enforcement already lives in ``ConfluenceHttpSource.__init__``
(confluence_client.py), which raises a clear ``ValueError`` - promoting it to a config-level
required var would duplicate that check with a different error type/message.
"""
from __future__ import annotations

import os
from dataclasses import dataclass


def _required(name: str, env: dict[str, str]) -> str:
    value = env.get(name)
    if not value:
        raise RuntimeError(f"missing required env var: {name}")
    return value


def _csv(name: str, env: dict[str, str]) -> tuple[str, ...]:
    raw = env.get(name, "")
    return tuple(part.strip() for part in raw.split(",") if part.strip())


def _bool(name: str, env: dict[str, str], *, default: bool) -> bool:
    raw = env.get(name)
    if raw is None:
        return default
    value = raw.strip().lower()
    if value == "true":
        return True
    if value == "false":
        return False
    raise RuntimeError(f"{name} must be true or false")


@dataclass(frozen=True)
class Config:
    s3_bucket: str
    knowledge_base_id: str
    data_source_id: str
    confluence_base_url: str
    confluence_secret_arn: str
    region: str
    # Optional: which spaces to export. Empty here is NOT a config-level error - see module
    # docstring; the client itself refuses to run against zero spaces.
    spaces: tuple[str, ...]
    # Text-only is the trial default. Capturing binary attachments requires explicit opt-in.
    capture_attachments: bool

    @staticmethod
    def from_env(env: dict[str, str] | None = None) -> "Config":
        env = dict(os.environ if env is None else env)
        return Config(
            s3_bucket=_required("S3_BUCKET", env),
            knowledge_base_id=_required("KNOWLEDGE_BASE_ID", env),
            data_source_id=_required("DATA_SOURCE_ID", env),
            confluence_base_url=_required("CONFLUENCE_BASE_URL", env),
            confluence_secret_arn=_required("CONFLUENCE_SECRET_ARN", env),
            region=env.get("AWS_REGION", "eu-west-1"),  # invariant #1
            spaces=_csv("CONFLUENCE_SPACES", env),
            capture_attachments=_bool("CAPTURE_ATTACHMENTS", env, default=False),
        )
