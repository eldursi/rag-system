"""Confluence page bodies as rendered HTML for retrieval, plus S3 keys and metadata files.

The body is Confluence's ``export_view`` HTML (D-126): macros are rendered on the server and links
are absolute. It is stored as-is in a fixed document and parsed by the Bedrock default parser; we
convert nothing. Identical input must produce identical output - the content SHA gates rewrites
(invariant I1).
"""
from __future__ import annotations

import html

from common.metadata import parse_epoch, serialize_metadata

from .models import ConfluencePage

# Indexed prefix: both engines' data sources crawl confluence/.
PAGE_PREFIX = "confluence/"
MANIFEST_KEY = "ingestion-state/confluence-manifest.json"


def page_text(page: ConfluencePage) -> str:
    """A fixed HTML document around the rendered body, with the escaped title as ``<title>`` and as
    an ``<h1>`` unless the body already starts with that heading (D-126)."""
    title = html.escape(page.title)
    heading = f"<h1>{title}</h1>"
    body = page.body_html if page.body_html.lstrip().startswith(heading) else f"{heading}\n{page.body_html}"
    return (
        f'<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>{title}</title></head>\n'
        f"<body>\n{body}\n</body></html>\n"
    )


def page_key(page: ConfluencePage) -> str:
    return f"{PAGE_PREFIX}{page.space}/{page.page_id}.html"


def build_page_metadata(page: ConfluencePage) -> str:
    """Typed metadataAttributes metadata file, the same form as the GitLab export (``common.metadata``).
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
    return serialize_metadata(attributes)
