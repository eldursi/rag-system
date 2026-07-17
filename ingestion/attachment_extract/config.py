"""Environment-driven config for the attachment-extraction Lambda. Fail fast at cold start on a
missing REQUIRED var rather than mid-run (mirrors gitlab_export/config.py's discipline).

``BDA_PROJECT_ARN`` and ``MAX_ATTACHMENTS_PER_RUN`` are deliberately OPTIONAL (see the docstrings
below) — do not promote them to required.
"""
from __future__ import annotations

import os
from dataclasses import dataclass


def _required(name: str, env: dict[str, str]) -> str:
    value = env.get(name)
    if not value:
        raise RuntimeError(f"missing required env var: {name}")
    return value


@dataclass(frozen=True)
class Config:
    s3_bucket: str
    knowledge_base_id: str
    data_source_id: str
    # BDA_PROFILE_ARN is required; read from the console, injected via CDK context, never
    # invented (working agreement). Missing config fails fast at cold start.
    bda_profile_arn: str
    # Optional: a specific BDA project; None uses the account default profile behavior.
    bda_project_arn: str | None
    region: str
    # Optional: bounds paid BDA calls per run; the manifest carries progress across nights.
    max_attachments_per_run: int

    @staticmethod
    def from_env(env: dict[str, str] | None = None) -> "Config":
        env = dict(os.environ if env is None else env)
        return Config(
            s3_bucket=_required("S3_BUCKET", env),
            knowledge_base_id=_required("KNOWLEDGE_BASE_ID", env),
            data_source_id=_required("DATA_SOURCE_ID", env),
            bda_profile_arn=_required("BDA_PROFILE_ARN", env),
            bda_project_arn=env.get("BDA_PROJECT_ARN") or None,
            region=env.get("AWS_REGION", "eu-west-1"),  # invariant #1
            max_attachments_per_run=int(env.get("MAX_ATTACHMENTS_PER_RUN", "20")),
        )
