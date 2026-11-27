"""Confluence records the adapter reads; engine types live in ``common.engine``. Pure
dataclasses, no boto3 or urllib here."""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class PageSummary:
    """One current page as a space listing reports it, without its body (REST v2, D-77)."""

    space: str  # the configured space key whose listing reported the page
    page_id: str
    version: int
    parent_id: str  # "" for a page at the top of its space
    title: str
    deprecated: bool = False  # the page carries the 'deprecated' label (the space's label listing, D-101)


@dataclass(frozen=True)
class ConfluencePage:
    """One page as ``read_page`` returns it: the rendered body plus what the metadata file needs."""

    space: str
    page_id: str
    title: str
    version: int
    url: str  # absolute web UI URL - the citation target
    body_html: str  # Confluence "export_view" format: HTML rendered on the server (D-126)
    # Freshness metadata. updated_at is the version's ISO timestamp (the last-edit time).
    # deprecated is True when the page carries a 'deprecated' label.
    updated_at: str = ""
    deprecated: bool = False
    parent_id: str = ""


class SpaceUnreadable(Exception):
    """A space that could not be listed after retries; the adapter marks it stale (ticket 07)."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason
