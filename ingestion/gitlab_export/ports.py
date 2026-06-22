"""Injected boundary Protocols — the seams that keep ``sync.py`` AWS-free and testable.

Mirrors the hexagonal discipline of the TS side (ports/adapters, ADR-0012): the orchestrator
depends only on these Protocols; real implementations (boto3 S3/DynamoDB, python-gitlab,
Bedrock StartIngest) live in aws_adapters.py / gitlab_client.py and are wired in handler.py.
Tests pass in-memory fakes (tests/fakes.py) so the I1 logic runs with zero AWS calls (ADR-0013).
"""
from __future__ import annotations

from typing import Protocol

from .models import Identifier, SourceDoc, SourceListing


class GitLabSource(Protocol):
    def list_documents(self) -> SourceListing:
        """Enumerate every employee-readable, org-wide-approved Markdown doc (ADR-0010), returning
        the fetched docs plus ``seen_keys`` (s3_keys of all docs proven to exist). The adapter owns
        allowlist scoping — restricted repos/paths must never reach the orchestrator.

        MUST raise (not return a partial listing) if it cannot enumerate an allowlisted repo —
        otherwise the missing docs would be tombstoned as deletions (Codex H1). It MAY omit a
        single file whose content fetch failed, provided that file's key stays in ``seen_keys``."""
        ...


class ObjectStore(Protocol):
    def get_text(self, key: str) -> str | None:
        """Return the object body as text, or None if it does not exist (e.g. first-run manifest)."""
        ...

    def put_text(self, key: str, body: str, content_type: str) -> None: ...

    def delete(self, key: str) -> None:
        """Idempotent delete — deleting a missing key is not an error (tombstone re-runs)."""
        ...


class ExactIndex(Protocol):
    def put_identifier(self, identifier: Identifier, doc: SourceDoc) -> None:
        """Upsert an exact-lookup row keyed by ``identifier.key`` (``kind#value``) with the
        passage text/title/sourceUri the DynamoExactLookup adapter reads."""
        ...

    def delete_identifier(self, identifier: Identifier) -> None:
        """Idempotent delete of an exact-lookup row (identifier removed from a doc, or doc gone)."""
        ...


class KbSync(Protocol):
    def start_ingest(self) -> None:
        """Trigger the managed KB's incremental sync of the S3 data source after writes/deletes.

        [VERIFY] (ADR-0011) the exact operation name/shape for the *managed* KB at the gate —
        the standard Bedrock Agent API is StartIngestionJob; docs/01 §9 records the launch-week
        name as StartIngest. The adapter, not the orchestrator, owns that detail."""
        ...
