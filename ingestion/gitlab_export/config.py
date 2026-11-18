"""Environment-driven config for the GitLab export Lambda. Fails at cold start on a missing
variable rather than mid-run. ``AWS_REGION`` is read by ``common.handler``, not here."""
from __future__ import annotations

import os
from dataclasses import dataclass

from common.config import csv, required


@dataclass(frozen=True)
class Config:
    s3_bucket: str
    exact_table: str
    knowledge_base_id: str
    data_source_id: str
    gitlab_base_url: str
    gitlab_token_secret_arn: str
    # ADR-0010: ONLY these employee-readable, org-wide-approved projects are ingested. Empty is a
    # hard error - we never default to "all projects" (that would risk indexing restricted repos).
    allowed_projects: tuple[str, ...]
    # Optional path-prefix allowlist within those projects (e.g. "docs/,runbooks/"); empty = all.
    allowed_path_prefixes: tuple[str, ...]

    @staticmethod
    def from_env(env: dict[str, str] | None = None) -> "Config":
        env = dict(os.environ if env is None else env)
        allowed = csv("ALLOWED_PROJECTS", env)
        if not allowed:
            # Closed by default (ADR-0010): no allowlist means ingest nothing, surfaced as an
            # error rather than a silent wide crawl.
            raise RuntimeError("ALLOWED_PROJECTS must list the employee-readable repos (ADR-0010)")
        return Config(
            s3_bucket=required("S3_BUCKET", env),
            exact_table=required("EXACT_TABLE_NAME", env),
            knowledge_base_id=required("KNOWLEDGE_BASE_ID", env),
            data_source_id=required("DATA_SOURCE_ID", env),
            gitlab_base_url=env.get("GITLAB_BASE_URL", "https://gitlab.com"),
            gitlab_token_secret_arn=required("GITLAB_TOKEN_SECRET_ARN", env),
            allowed_projects=allowed,
            allowed_path_prefixes=csv("ALLOWED_PATH_PREFIXES", env),
        )
