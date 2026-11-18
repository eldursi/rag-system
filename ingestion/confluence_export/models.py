"""Domain models for the Confluence export. Mirrors gitlab_export's hexagonal discipline: pure
dataclasses, no boto3/urllib here."""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class ConfluencePage:
    space: str
    page_id: str
    title: str
    version: int
    url: str  # absolute web UI URL - the citation target
    body_html: str  # Confluence "storage" format (XHTML)
    # Freshness metadata (slice 5). updated_at is the version's ISO timestamp (version.when - the
    # authoritative last-edit time, already returned with the version expand). deprecated is True
    # when the page carries a 'deprecated' label. Defaulted so older call sites/tests stay valid.
    updated_at: str = ""
    deprecated: bool = False


@dataclass(frozen=True)
class PageListing:
    """Every current page of the spaces that could be listed, plus ``stale``: the spaces that
    could not be listed after retries, with the reason (ticket 07). A stale space has no pages
    here, never a partial set."""

    pages: list[ConfluencePage]
    stale: dict[str, str] = field(default_factory=dict)
