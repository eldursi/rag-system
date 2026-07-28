"""Shared boundary Protocols used by more than one exporter package (mirrors the hexagonal
discipline of the TS side, ADR-0012). Source-agnostic - no boto3 here.

Previously each of gitlab_export/ports.py, confluence_export/sync.py, and
attachment_extract/sync.py defined its own identical ``KbSync`` Protocol (and confluence/
attachment each defined an identical bytes-oriented ``ObjectStore``); this module is the ONE
definition (Codex Low, slice-cleanup).
"""
from __future__ import annotations

from typing import Protocol


class KbSync(Protocol):
    def start_ingest(self) -> None:
        """Trigger the KB's incremental sync of the S3 data source after writes/deletes.

        [VERIFY] (ADR-0011) the exact operation name/shape for the *managed* KB at the gate -
        the standard Bedrock Agent API is StartIngestionJob. The adapter, not the orchestrator,
        owns that detail."""
        ...


class ObjectStore(Protocol):
    """Bytes-oriented object store - used by the Confluence and attachment-extract exporters
    (attachments are binary). GitLab's export is text-only and keeps its own
    ``get_text``/``put_text`` ``ObjectStore`` Protocol local to ``gitlab_export/ports.py`` - a
    genuinely different shape, not consolidated here."""

    def get(self, key: str) -> bytes | None: ...

    def put(self, key: str, body: bytes) -> None: ...

    def delete(self, key: str) -> None:
        """Idempotent delete - deleting a missing key is not an error (tombstone re-runs)."""
        ...


class NoopKbSync:
    """KbSync stand-in when the Step Functions sync workflow owns StartIngestionJob (docs/11
    Part 2 - exactly one sync owner); the export then only writes evidence."""

    def start_ingest(self) -> None:
        return None
