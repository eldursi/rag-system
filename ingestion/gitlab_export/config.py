"""Environment-driven config for the GitLab export Lambda. Fails at cold start on a missing
variable rather than mid-run. ``AWS_REGION`` is read by ``common.handler``, not here."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from common.allowlist import load_allowlist
from common.config import csv, required

# Written at synth time into the deployment package (infra/constructs/ingestion-construct.ts).
ALLOWED_PROJECTS_FILE = "allowed-projects.json"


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
    def from_env(env: dict[str, str] | None = None, bundle_dir: Path | None = None) -> "Config":
        env = dict(os.environ if env is None else env)
        # D-121: the list is a bundled file, not an env var (4 KB env cap). Closed by default
        # (ADR-0010): a missing, empty or malformed file raises here, never a wide crawl.
        allowed = load_allowlist(ALLOWED_PROJECTS_FILE, base_dir=bundle_dir)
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
