"""The GitLab source port - the seam that keeps the adapter testable without network calls.

The real implementation is ``gitlab_client.GitLabHttpSource``; tests pass ``tests/fakes.FakeGitLab``.
The store, exact-index and KB ports are the engine's (``common.engine``).
"""
from __future__ import annotations

from typing import Protocol

from .models import SourceListing

__all__ = ["GitLabSource"]


class GitLabSource(Protocol):
    def list_documents(self) -> SourceListing:
        """Enumerate every employee-readable, org-wide-approved Markdown doc (ADR-0010), returning
        the fetched docs plus ``seen_keys`` (s3_keys of all docs proven to exist). The adapter owns
        allowlist scoping - restricted repos/paths must never reach the engine.

        MUST raise (not return a partial listing) if it cannot enumerate an allowlisted repo -
        otherwise the missing docs would be tombstoned as deletions (Codex H1). It MAY omit a
        single file whose content fetch failed, provided that file's key stays in ``seen_keys``
        AND is reported in ``incomplete_keys`` - preserving the old object without declaring the
        export incomplete would let stale evidence keep a fresh watermark (F3)."""
        ...
