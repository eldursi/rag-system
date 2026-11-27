"""The Confluence source port - the seam that keeps the adapter testable without network calls.

The real implementation is ``confluence_client.ConfluenceHttpSource``. The store and exact-index
ports are the engine's (``common.engine``).
"""
from __future__ import annotations

from typing import Protocol

from .models import ConfluencePage, PageSummary


class ConfluenceSource(Protocol):
    spaces: tuple[str, ...]  # the allowlisted space keys (ADR-0010)

    def space_id(self, space: str) -> str:
        """The id of the space with this key. Raises ``common.engine.ScopeUnreadable`` after retries."""
        ...

    def list_space(self, space: str, space_id: str) -> list[PageSummary]:
        """Every current page of the space, without bodies, each with its ``deprecated`` label.
        Never a partial set: raises ``common.engine.ScopeUnreadable`` when any listing page, or
        the label listing, fails after retries."""
        ...

    def read_page(self, page: PageSummary) -> ConfluencePage | None:
        """One page with its ``export_view`` body. ``None`` when it could not be read after retries
        (unread: its old object is kept and the export is incomplete)."""
        ...
