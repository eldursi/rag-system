"""Wire one source's cleanup to its checkpoint, corpus, exact rows and source lock."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

from common.allowlist import load_allowlist
from common.aws_adapters import S3ObjectStore
from common.cleanup_removed_scopes import cleanup_removed_scopes
from common.config import required
from common.engine import utc_iso
from common.lock import DRAINING_ATTR, DynamoSourceLock, LockLost
from common.scope_checkpoint_store import ScopeCheckpointStore

TIME_MARGIN_MS = 60_000
CLEANUP_BATCH = 500


@dataclass(frozen=True)
class CleanupAdapter:
    name: str
    scopes: tuple[str, ...]
    identifier_kinds: frozenset[str]

    @property
    def state_prefix(self):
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

    def scope_prefix(self, scope):
        return f"{self.key_prefix}{scope.strip('/')}/"


class ExactDelete:
    def __init__(self, table):
        self.table = table

    def delete_identifier(self, identifier, document_key):
        self.table.delete_item(Key={"pk": identifier.key, "sk": document_key})


def handle(event, context, env, session, scopes, kinds, *, now=None):
    source = required("SOURCE_NAME", env)
    if source not in ("gitlab", "confluence") or event.get("source") != source:
        raise ValueError("cleanup source must match the configured source")
    owner = event.get("owner")
    if not isinstance(owner, str) or not owner.startswith("export#") or len(owner) <= len("export#"):
        raise ValueError("cleanup requires an export lock owner")
    clock = (lambda: now) if now is not None else (lambda: datetime.now(timezone.utc))
    bucket = required("S3_BUCKET", env)
    table = session.resource("dynamodb").Table(required("CONTROL_TABLE_NAME", env))
    lock = DynamoSourceLock(table, 0)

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
    adapter = CleanupAdapter(source, tuple(scopes), frozenset(kinds) if source == "gitlab" else frozenset())
    exact = ExactDelete(session.resource("dynamodb").Table(required("EXACT_TABLE_NAME", env))) if source == "gitlab" else None
    remaining_ms = context.get_remaining_time_in_millis()
    expires = utc_iso(clock() + timedelta(milliseconds=remaining_ms + TIME_MARGIN_MS))
    return cleanup_removed_scopes(
        adapter, ScopeCheckpointStore(s3, bucket, source), S3ObjectStore(s3, bucket), exact,
        assert_owner, CLEANUP_BATCH, lambda: context.get_remaining_time_in_millis() <= TIME_MARGIN_MS,
        context.aws_request_id, expires, now=clock(),
    )


def lambda_handler(event, context):
    import boto3

    source = required("SOURCE_NAME", os.environ)
    scopes = load_allowlist("allowed-projects.json" if source == "gitlab" else "allowed-spaces.json")
    contract = json.loads((Path(__file__).resolve().parents[1] / "document-metadata.contract.json").read_text("utf-8"))
    session = boto3.session.Session(region_name=os.environ.get("AWS_REGION", "eu-west-1"))
    return handle(event, context, os.environ, session, scopes, contract["identifierKinds"])
