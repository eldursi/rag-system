"""Confluence storage-format (XHTML) → Markdown for retrieval, plus S3 keys and metadata sidecars.

The conversion lives in ``storage_markdown`` (ticket 44, D-62): headings, tables, fenced code,
links and lists survive, macros follow one policy, and images/attachments become inline
`[image: …]` markers so retrieval can SEE that a diagram exists at that point. Identical input must
always produce identical output - the content SHA gates rewrites (invariant I1), so this
conversion must stay deterministic.
"""
from __future__ import annotations

import json

from common.metadata import parse_epoch, serialize_sidecar

from .models import ConfluencePage
from .storage_markdown import storage_to_markdown

# Indexed prefix: both engines' data sources crawl confluence/.
PAGE_PREFIX = "confluence/"
MANIFEST_KEY = "ingestion-state/confluence-manifest.json"


def page_text(page: ConfluencePage) -> str:
    """Deterministic Markdown for a page: title heading + the converted body (ticket 44, D-62)."""
    body = storage_to_markdown(page.body_html, page_url=page.url, space=page.space)
    return f"# {page.title}\n\n{body}\n"


def page_key(page: ConfluencePage) -> str:
    return f"{PAGE_PREFIX}{page.space}/{page.page_id}.md"


def build_page_sidecar(page: ConfluencePage) -> str:
    """Typed metadataAttributes sidecar, the same form as the GitLab export (``common.metadata``).
    Keys are shared with GitLab where meanings match (source/url/title) so retrieval filters work
    across sources; url/title/commit are the non-filterable index keys (D-22).

    Freshness metadata: deprecated (always present, the retrieval filter key) and modified_at
    (epoch from the version's ``createdAt``, dropped if absent)."""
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
