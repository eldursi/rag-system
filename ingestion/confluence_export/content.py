"""Confluence storage-format (XHTML) → clean retrieval text, plus S3 keys and metadata sidecars.

The text conversion is deliberately simple (stdlib HTMLParser): block elements become line
breaks, list items become bullets, and images/attachments become inline `[image: …]` markers so
retrieval can SEE that a diagram exists at that point even before the BDA slice extracts its
content. Identical input must always produce identical output — the content SHA gates rewrites
(invariant I1), so this conversion must stay deterministic.
"""
from __future__ import annotations

import json
from html.parser import HTMLParser

from common.hashing import content_sha  # shared, source-agnostic (slice-cleanup Commit 2)
from common.metadata import parse_epoch, serialize_sidecar  # shared (slice 5 / Commit 2)

from .models import ConfluenceAttachment, ConfluencePage

# Re-exported so existing callers (confluence_export.sync, tests) using content.content_sha keep
# working; the implementation lives in the neutral common.hashing module (slice-cleanup Commit 2).
__all__ = ["content_sha"]

# Indexed prefix: both engines' data sources crawl confluence/. Attachments live OUTSIDE it —
# raw binaries are not indexable text; the BDA slice writes their extracted text INTO confluence/.
PAGE_PREFIX = "confluence/"
ATTACHMENT_PREFIX = "confluence-attachments/"
MANIFEST_KEY = "ingestion-state/confluence-manifest.json"

_BLOCK_TAGS = {"p", "div", "li", "tr", "br", "h1", "h2", "h3", "h4", "h5", "h6", "table", "ul", "ol"}


class _TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self._skip_depth = 0  # inside <style>/<script>

    def handle_starttag(self, tag: str, attrs) -> None:  # noqa: ANN001
        if tag in ("style", "script"):
            self._skip_depth += 1
            return
        if tag == "li":
            self.parts.append("\n- ")
        elif tag in _BLOCK_TAGS:
            self.parts.append("\n")
        elif tag in ("img",):
            alt = dict(attrs).get("alt") or dict(attrs).get("src") or "image"
            self.parts.append(f"[image: {alt}]")
        elif tag == "ri:attachment":
            # Confluence storage format: <ac:image><ri:attachment ri:filename="x.png"/></ac:image>
            filename = dict(attrs).get("ri:filename") or "attachment"
            self.parts.append(f"[image: {filename}]")

    def handle_endtag(self, tag: str) -> None:
        if tag in ("style", "script") and self._skip_depth > 0:
            self._skip_depth -= 1

    def handle_data(self, data: str) -> None:
        if self._skip_depth == 0 and data:
            self.parts.append(data)


def page_text(page: ConfluencePage) -> str:
    """Deterministic clean text for a page: title heading + extracted body text."""
    extractor = _TextExtractor()
    extractor.feed(page.body_html)
    body = "".join(extractor.parts)
    # Collapse runs of blank lines/spaces deterministically.
    lines = [" ".join(line.split()) for line in body.splitlines()]
    cleaned = "\n".join(line for line in lines if line)
    return f"# {page.title}\n\n{cleaned}\n"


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
    """Provenance for a captured binary: which page it belongs to and where it came from — the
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
