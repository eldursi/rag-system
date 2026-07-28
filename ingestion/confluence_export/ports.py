"""Injected boundary Protocols - the seams that keep ``sync.py`` AWS-free and testable.

Mirrors gitlab_export/ports.py: the orchestrator depends only on these Protocols; real
implementations (boto3 S3, urllib Confluence client, Bedrock StartIngestionJob) live in
aws_adapters.py / confluence_client.py and are wired in handler.py. ``KbSync``/``ObjectStore``
are the shared, source-agnostic Protocols from common.ports (identical to attachment_extract's
and, for KbSync, gitlab_export's); ``ConfluenceSource`` is source-specific and stays local.
"""
from __future__ import annotations

from typing import Protocol

from common.ports import KbSync, ObjectStore  # shared, source-agnostic (slice-cleanup Commit 2)

from .models import ConfluenceAttachment, ConfluencePage

__all__ = ["ConfluenceSource", "KbSync", "ObjectStore"]


class ConfluenceSource(Protocol):
    def list_pages(self) -> list[ConfluencePage]:
        """All pages in the allowlisted spaces. MUST raise on any listing failure (fail closed)."""
        ...

    def list_attachments(self, page: ConfluencePage) -> list[ConfluenceAttachment]: ...

    def download_attachment(self, att: ConfluenceAttachment) -> bytes: ...
