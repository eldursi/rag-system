"""Confluence records the adapter reads; engine types live in ``common.engine``. Pure
dataclasses, no boto3 or urllib here."""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class PageSummary:
    """One current page as a space listing reports it, without its body (REST v2)."""

    space: str  # the configured space key whose listing reported the page
    page_id: str
    version: int
    parent_id: str  # "" for a page at the top of its space
    title: str
    deprecated: bool = False  # the page carries the 'deprecated' label (from the space's label listing)


@dataclass(frozen=True)
class ConfluencePage:
    """One page as ``read_page`` returns it: the rendered body plus what the metadata file needs."""

    space: str
    page_id: str
    title: str
    version: int
    url: str  # absolute web UI URL - the citation target
    body_html: str  # Confluence "export_view" format: HTML rendered on the server
    updated_at: str = ""  # the version's ISO timestamp (the last-edit time)
    deprecated: bool = False
    parent_id: str = ""
