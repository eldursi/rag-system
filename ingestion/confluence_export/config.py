"""Environment-driven config for the Confluence export Lambda. Fails at cold start on a missing
required variable rather than mid-run. ``AWS_REGION`` is read by ``common.handler``, not here.

``CONFLUENCE_SPACES`` is deliberately left OPTIONAL here (defaults empty): the actual
"at least one space" enforcement already lives in ``ConfluenceHttpSource.__init__``
(confluence_client.py), which raises a clear ``ValueError`` - promoting it to a config-level
required var would duplicate that check with a different error type/message.

``CONFLUENCE_BASE_URL`` is the site (``https://<site>.atlassian.net``, email + API token) or the
API gateway (``https://api.atlassian.com/ex/confluence/<cloudId>``, scoped token); see D-77.
"""
from __future__ import annotations

import os
from dataclasses import dataclass

from common.config import csv, required


@dataclass(frozen=True)
class Config:
    s3_bucket: str
    knowledge_base_id: str
    data_source_id: str
    confluence_base_url: str
    confluence_secret_arn: str
    # Optional: which spaces to export. Empty here is NOT a config-level error - see module
    # docstring; the client itself refuses to run against zero spaces.
    spaces: tuple[str, ...]

    @staticmethod
    def from_env(env: dict[str, str] | None = None) -> "Config":
        env = dict(os.environ if env is None else env)
        return Config(
            s3_bucket=required("S3_BUCKET", env),
            knowledge_base_id=required("KNOWLEDGE_BASE_ID", env),
            data_source_id=required("DATA_SOURCE_ID", env),
            confluence_base_url=required("CONFLUENCE_BASE_URL", env),
            confluence_secret_arn=required("CONFLUENCE_SECRET_ARN", env),
            spaces=csv("CONFLUENCE_SPACES", env),
        )
