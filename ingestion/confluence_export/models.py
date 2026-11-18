"""Domain models for the Confluence export. Mirrors gitlab_export's hexagonal discipline: pure
dataclasses, no boto3/urllib here."""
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


@dataclass(frozen=True)
class ConfluencePage:
    space: str
    page_id: str
    title: str
    version: int
    url: str  # absolute web UI URL - the citation target
    body_html: str  # Confluence "storage" format (XHTML)
    # Freshness metadata (slice 5). updated_at is the version's ISO timestamp (the authoritative
    # last-edit time). deprecated is True when the page carries a 'deprecated' label. Defaulted so
    # older call sites/tests stay valid.
    updated_at: str = ""
    deprecated: bool = False
    parent_id: str = ""


class SpaceUnreadable(Exception):
    """A space that could not be listed after retries; the adapter marks it stale (ticket 07)."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason
