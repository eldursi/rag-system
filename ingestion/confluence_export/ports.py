"""The Confluence source port - the seam that keeps the adapter testable without network calls.

The real implementation is ``confluence_client.ConfluenceHttpSource``. The store and KB ports are
the engine's (``common.engine``).
"""
from __future__ import annotations

from typing import Protocol

from .models import PageListing

__all__ = ["ConfluenceSource"]


class ConfluenceSource(Protocol):
    def list_pages(self) -> PageListing:
        """All pages in the allowlisted spaces. A space that cannot be listed after retries is
        named in ``PageListing.stale`` with no pages, never a partial set (ticket 07); when no
        space can be listed, MUST raise (fail closed)."""
        ...
