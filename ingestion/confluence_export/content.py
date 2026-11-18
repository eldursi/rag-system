"""Confluence storage-format (XHTML) → Markdown for retrieval, plus S3 keys and metadata sidecars.

The conversion lives in ``storage_markdown`` (ticket 44, D-62): headings, tables, fenced code,
links and lists survive, macros follow one policy, and images/attachments become inline
`[image: …]` markers so retrieval can SEE that a diagram exists at that point. Identical input must
always produce identical output - the content SHA gates rewrites (invariant I1), so this
conversion must stay deterministic.
"""
from __future__ import annotations

import json

from common.hashing import content_sha  # shared, source-agnostic (slice-cleanup Commit 2)
from common.metadata import parse_epoch, serialize_sidecar  # shared (slice 5 / Commit 2)

from .models import ConfluenceAttachment, ConfluencePage
from .storage_markdown import storage_to_markdown

# Re-exported so existing callers (confluence_export.sync, tests) using content.content_sha keep
# working; the implementation lives in the neutral common.hashing module (slice-cleanup Commit 2).
__all__ = ["content_sha"]

# Indexed prefix: both engines' data sources crawl confluence/. Attachments live OUTSIDE it -
# raw binaries are not indexable text; the BDA slice writes their extracted text INTO confluence/.
PAGE_PREFIX = "confluence/"
ATTACHMENT_PREFIX = "confluence-attachments/"
MANIFEST_KEY = "ingestion-state/confluence-manifest.json"


def page_text(page: ConfluencePage) -> str:
    """Deterministic Markdown for a page: title heading + the converted body (ticket 44, D-62)."""
    body = storage_to_markdown(page.body_html, page_url=page.url, space=page.space)
    return f"# {page.title}\n\n{body}\n"


def page_key(page: ConfluencePage) -> str:
    return f"{PAGE_PREFIX}{page.space}/{page.page_id}.md"


def sidecar_key(key: str) -> str:
    return f"{key}.metadata.json"


def attachment_key(att: ConfluenceAttachment) -> str:
    return f"{ATTACHMENT_PREFIX}{att.space}/{att.page_id}/{att.attachment_id}-{att.filename}"


def build_page_sidecar(page: ConfluencePage) -> str:
    """Typed metadataAttributes sidecar (same live-confirmed form as the GitLab export). Keys are
    shared with GitLab where meanings match (source/url/title) so retrieval filters work across
    sources; url/title/commit are the non-filterable index keys (docs/11 Part 1).

    Freshness metadata (slice 5): deprecated (always present, for retrieval de-emphasis) and
    modified_at (epoch from the authoritative version.when, dropped if absent)."""
    attributes = {
        "source": "confluence",
        "space": page.space,
        "page_id": page.page_id,
        "version": str(page.version),
        "url": page.url,
        "title": page.title,
        "deprecated": page.deprecated,
        "modified_at": parse_epoch(page.updated_at) if page.updated_at else None,
    }
    return serialize_sidecar(attributes)


def build_attachment_sidecar(att: ConfluenceAttachment, page_url: str, deprecated: bool = False) -> str:
    """Provenance for a captured binary: which page it belongs to and where it came from - the
    BDA slice reads this to attribute extracted text back to the source page. Carries the page's
    ``deprecated`` flag so the extracted text INHERITS it (slice 5: a deprecated page's diagrams
    are de-emphasised too)."""
    payload = {
        "source": "confluence-attachment",
        "space": att.space,
        "page_id": att.page_id,
        "attachment_id": att.attachment_id,
        "filename": att.filename,
        "media_type": att.media_type,
        "version": str(att.version),
        "page_url": page_url,
        "deprecated": deprecated,
    }
    return json.dumps(payload, sort_keys=True, separators=(",", ":"))
