"""Domain models for the Confluence export. Mirrors gitlab_export's hexagonal discipline: pure
dataclasses, no boto3/urllib here."""
from __future__ import annotations

from dataclasses import dataclass, field


# Attachment media types we capture (multimodal evidence for the BDA slice). Anything else —
# archives, executables, unknown blobs — is skipped: not evidence, possible liability.
CAPTURED_MEDIA_TYPES = (
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/svg+xml",
    "image/webp",
    "application/pdf",
)


@dataclass(frozen=True)
class ConfluencePage:
    space: str
    page_id: str
    title: str
    version: int
    url: str  # absolute web UI URL — the citation target
    body_html: str  # Confluence "storage" format (XHTML)
    # Freshness metadata (slice 5). updated_at is the version's ISO timestamp (version.when — the
    # authoritative last-edit time, already returned with the version expand). deprecated is True
    # when the page carries a 'deprecated' label. Defaulted so older call sites/tests stay valid.
    updated_at: str = ""
    deprecated: bool = False


@dataclass(frozen=True)
class ConfluenceAttachment:
    space: str
    page_id: str
    attachment_id: str
    filename: str
    media_type: str
    version: int
    download_path: str  # relative download path from the Confluence API


@dataclass
class SyncResult:
    written: int = 0
    sidecars_written: int = 0
    attachments_written: int = 0
    tombstoned: int = 0
    unchanged: int = 0
    ingest_triggered: bool = False
    skipped_attachments: list[str] = field(default_factory=list)
