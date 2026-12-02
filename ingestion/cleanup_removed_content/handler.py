"""Wire one source's cleanup to its checkpoint, corpus and source lock."""
from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from common.allowlist import load_allowlist
from common.aws_adapters import S3ObjectStore
from common.cleanup_removed_content import cleanup_removed_content
from common.config import required
from common.engine import utc_iso
from common.lock import DRAINING_ATTR, DynamoSourceLock, LockLost
from common.checkpoint_store import CheckpointStore

TIME_MARGIN_MS = 60_000
CLEANUP_BATCH = 500


@dataclass(frozen=True)
class CleanupAdapter:
    name: str
    projects_or_spaces: tuple[str, ...]

    @property
    def checkpoint_prefix(self):
        return f"ingestion-state/{self.name}/"

    @property
    def key_prefix(self):
        return f"{self.name}/"

    @property
    def cursor_fields(self):
        return ("defaultBranch", "sha") if self.name == "gitlab" else ("spaceId",)

    @property
    def optional_cursor_fields(self):
        return () if self.name == "gitlab" else ("deprecated",)

    def document_prefix(self, project_or_space):
        return f"{self.key_prefix}{project_or_space.strip('/')}/"


def handle(event, context, env, session, projects_or_spaces, *, now=None):
    source = required("SOURCE_NAME", env)
    if source not in ("gitlab", "confluence") or event.get("source") != source:
        raise ValueError("cleanup source must match the configured source")
    owner = event.get("owner")
    if not isinstance(owner, str) or not owner.startswith("import#") or len(owner) <= len("import#"):
        raise ValueError("cleanup requires an import owner")
    clock = (lambda: now) if now is not None else (lambda: datetime.now(timezone.utc))
    bucket = required("S3_BUCKET", env)
    table = session.resource("dynamodb").Table(required("SYSTEM_STATE_TABLE_NAME", env))
    lock = DynamoSourceLock(table)

    def assert_owner():
        held = lock.holder(source)
        expiry = held.get("lockExpiresAt")
        try:
            expires_at = datetime.strptime(expiry, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            raise LockLost(f"{source} lock has an invalid expiry") from None
        if (held.get("lockOwner") != owner or held.get(DRAINING_ATTR) or utc_iso(expires_at) != expiry
                or expires_at <= clock()):
            raise LockLost(f"{owner} no longer holds the {source} lock")

    assert_owner()
    s3 = session.client("s3")
    adapter = CleanupAdapter(source, tuple(projects_or_spaces))
    remaining_ms = context.get_remaining_time_in_millis()
    expires = utc_iso(clock() + timedelta(milliseconds=remaining_ms + TIME_MARGIN_MS))
    return cleanup_removed_content(
        adapter, CheckpointStore(s3, bucket, source), S3ObjectStore(s3, bucket),
        assert_owner, CLEANUP_BATCH, lambda: context.get_remaining_time_in_millis() <= TIME_MARGIN_MS,
        context.aws_request_id, expires, now=clock(),
    )


def lambda_handler(event, context):
    import boto3

    source = required("SOURCE_NAME", os.environ)
    projects_or_spaces = load_allowlist("allowed-projects.json" if source == "gitlab" else "allowed-spaces.json")
    session = boto3.session.Session(region_name=os.environ.get("AWS_REGION", "eu-west-1"))
    return handle(event, context, os.environ, session, projects_or_spaces)
