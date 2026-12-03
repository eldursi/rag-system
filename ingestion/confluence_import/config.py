"""Environment-driven config for the Confluence importer Lambda. Fails at cold start on a missing
required variable rather than mid-run. ``AWS_REGION`` is read by ``common.handler``, not here.

The space list is the bundled ``allowed-spaces.json``, read by ``common.allowlist.load_allowlist``.

``CONFLUENCE_BASE_URL`` is the site (``https://<site>.atlassian.net``, email + API token) or the
API gateway (``https://api.atlassian.com/ex/confluence/<cloudId>``, scoped token).
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from common.allowlist import load_allowlist
from common.config import required

# Written at synth time into the deployment package (infra/constructs/source-import-construct.ts).
ALLOWED_SPACES_FILE = "allowed-spaces.json"


@dataclass(frozen=True)
class Config:
    s3_bucket: str
    confluence_base_url: str
    confluence_secret_arn: str
    # ADR-0010: ONLY these employee-readable spaces, configured for import, are imported.
    spaces: tuple[str, ...]

    @staticmethod
    def from_env(env: dict[str, str] | None = None, bundle_dir: Path | None = None) -> "Config":
        env = dict(os.environ if env is None else env)
        return Config(
            s3_bucket=required("S3_BUCKET", env),
            confluence_base_url=required("CONFLUENCE_BASE_URL", env),
            confluence_secret_arn=required("CONFLUENCE_SECRET_ARN", env),
            spaces=load_allowlist(ALLOWED_SPACES_FILE, base_dir=bundle_dir),
        )
