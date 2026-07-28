"""Injected boundary Protocols - the seams that keep ``sync.py`` AWS-free and testable. Mirrors
gitlab_export/confluence_export's discipline: the orchestrator depends only on these Protocols;
real implementations (boto3 S3, Bedrock Data Automation, Bedrock StartIngestionJob) live in
aws_adapters.py / gitlab_export's aws_adapters.py and are wired in handler.py.

``KbSync``/``ObjectStore`` are the shared, source-agnostic Protocols from ``common.ports``;
``AttachmentCatalog``/``TextExtractor`` are source-specific and stay local. ``TerminalExtractionError``
is part of the ``TextExtractor`` contract (see its docstring), so it lives here next to the
Protocol it belongs to, rather than in ``models.py``.
"""
from __future__ import annotations

from typing import Protocol

from common.ports import KbSync, ObjectStore  # shared, source-agnostic (slice-cleanup Commit 2)

from .models import CapturedAttachment

__all__ = ["AttachmentCatalog", "KbSync", "ObjectStore", "TerminalExtractionError", "TextExtractor"]


class TerminalExtractionError(RuntimeError):
    """The attachment version can NEVER yield text (empty image, unsupported content). Recorded
    in the manifest so the paid call is not repeated until the attachment version changes."""


class AttachmentCatalog(Protocol):
    def list_captured(self) -> list[CapturedAttachment]:
        """All captured attachments (from their sidecars). MUST raise on listing failure."""
        ...


class TextExtractor(Protocol):
    def extract(self, attachment: CapturedAttachment) -> str:
        """Extracted text for one attachment. Raises TerminalExtractionError when this version
        can never yield text; any other exception is transient (caller fails soft per item)."""
        ...
