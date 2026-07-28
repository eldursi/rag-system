"""Domain data shapes for attachment text extraction. Frozen dataclasses (plus one plain result
dataclass), no boto3/network imports - mirrors gitlab_export/confluence_export's hexagonal
discipline (models.py holds pure data, sync.py holds orchestration, aws_adapters.py holds boto3).
"""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class CapturedAttachment:
    """One captured attachment, reconstructed from its provenance sidecar."""

    key: str  # S3 key of the raw binary
    space: str
    page_id: str
    attachment_id: str
    filename: str
    media_type: str
    version: str
    page_url: str
    deprecated: bool = False  # inherited from the source page (slice 5); default keeps old sidecars valid


@dataclass
class ExtractResult:
    extracted: int = 0
    unchanged: int = 0
    no_text: int = 0
    tombstoned: int = 0
    deferred: int = 0  # ran out of budget/time; picked up next run
    sidecars_refreshed: int = 0  # metadata-only sidecar rewrites (no re-extraction / no BDA re-bill)
    failed: list[str] = field(default_factory=list)
    ingest_triggered: bool = False
