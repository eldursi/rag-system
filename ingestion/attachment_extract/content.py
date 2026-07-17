"""Content helpers for attachment text extraction: S3 key scheme (captured binaries, extracted
docs, the manifest) and the KB metadata sidecar. Deterministic and AWS-free — mirrors
gitlab_export/confluence_export's content.py role.
"""
from __future__ import annotations

from common.metadata import serialize_sidecar  # shared, source-agnostic (slice 5 / Commit 2)

from .models import CapturedAttachment

MANIFEST_KEY = "ingestion-state/attachment-extract-manifest.json"
ATTACHMENT_PREFIX = "confluence-attachments/"  # where the Confluence exporter captures raw binaries
EXTRACT_PREFIX = "confluence/"  # extracted text lands INSIDE the indexed prefix


def extracted_doc_key(att: CapturedAttachment) -> str:
    # page_id is part of the identity (Codex High #1): an attachment moved between pages gets a
    # NEW doc key, so the old page's tombstone can never delete the new page's extraction.
    return f"{EXTRACT_PREFIX}{att.space}/attachments/{att.page_id}/{att.attachment_id}.md"


def build_sidecar(att: CapturedAttachment) -> str:
    """Typed metadataAttributes so citations resolve to the SOURCE PAGE (url) with the image
    filename as the title — a user clicking the citation lands on the page holding the image.

    Emits ``deprecated`` (slice 5) so every indexed doc carries it and the retrieval de-emphasis
    filter stays reliable — extracted text inherits the source page's deprecation."""
    attributes = {
        "source": "confluence-attachment-extract",
        "space": att.space,
        "page_id": att.page_id,
        "attachment_id": att.attachment_id,
        "version": att.version,
        "url": att.page_url,
        "title": att.filename,
        "deprecated": att.deprecated,
    }
    return serialize_sidecar(attributes)
