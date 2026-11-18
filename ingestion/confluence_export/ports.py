"""The Confluence source port - the seam that keeps the adapter testable without network calls.

The real implementation is ``confluence_client.ConfluenceHttpSource``. The store and KB ports are
the engine's (``common.engine``).
"""
from __future__ import annotations

from typing import Protocol

from .models import ConfluencePage

__all__ = ["ConfluenceSource"]


class ConfluenceSource(Protocol):
    def list_pages(self) -> list[ConfluencePage]:
        """All pages in the allowlisted spaces. MUST raise on any listing failure (fail closed)."""
        ...
