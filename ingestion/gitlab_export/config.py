"""Environment-driven config for the export Lambda. Fail fast at cold start on a missing var
rather than mid-run (mirrors compose.ts ``required`` discipline on the TS side)."""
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


@dataclass(frozen=True)
class Config:
    s3_bucket: str
    exact_table: str
    knowledge_base_id: str
    data_source_id: str
    gitlab_base_url: str
    gitlab_token_secret_arn: str
    region: str
    # ADR-0010: ONLY these employee-readable, org-wide-approved projects are ingested. Empty is a
    # hard error — we never default to "all projects" (that would risk indexing restricted repos).
    allowed_projects: tuple[str, ...]
    # Optional path-prefix allowlist within those projects (e.g. "docs/,runbooks/"); empty = all.
    allowed_path_prefixes: tuple[str, ...]

    @staticmethod
    def from_env(env: dict[str, str] | None = None) -> "Config":
        env = dict(os.environ if env is None else env)
        allowed = _csv("ALLOWED_PROJECTS", env)
        if not allowed:
            # Closed by default (cf. the closed-by-default /query CIDR placeholder, ADR-0009):
            # no allowlist → ingest nothing, surfaced as an error rather than a silent wide crawl.
            raise RuntimeError("ALLOWED_PROJECTS must list the employee-readable repos (ADR-0010)")
        return Config(
            s3_bucket=_required("S3_BUCKET", env),
            exact_table=_required("EXACT_TABLE_NAME", env),
            knowledge_base_id=_required("KNOWLEDGE_BASE_ID", env),
            data_source_id=_required("DATA_SOURCE_ID", env),
            gitlab_base_url=env.get("GITLAB_BASE_URL", "https://gitlab.com"),
            gitlab_token_secret_arn=_required("GITLAB_TOKEN_SECRET_ARN", env),
            region=env.get("AWS_REGION", "eu-west-1"),  # invariant #1
            allowed_projects=allowed,
            allowed_path_prefixes=_csv("ALLOWED_PATH_PREFIXES", env),
        )
