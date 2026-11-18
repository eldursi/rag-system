"""The GitLab source port - the seam that keeps the adapter testable without network calls.

The real implementation is ``gitlab_client.GitLabHttpSource``; tests pass ``tests/fakes.FakeGitLab``.
The store, exact-index and KB ports are the engine's (``common.engine``).
"""
from __future__ import annotations

from typing import Protocol

from .models import FileListing, GitLabFile, SourceDoc

__all__ = ["GitLabSource"]


class GitLabSource(Protocol):
    def list_files(self) -> FileListing:
        """Enumerate every employee-readable, org-wide-approved Markdown file (ADR-0010) with its
        blob id, without reading content, plus ``seen_keys`` (s3_keys of all files proven to
        exist). The adapter owns allowlist scoping - restricted repos/paths must never reach the
        engine.

        MUST NOT return a partial listing of a repo - otherwise the missing docs would be
        tombstoned as deletions (Codex H1). A repo that cannot be enumerated after retries is
        named in ``FileListing.stale`` with no files (ticket 07); when no repo can be enumerated,
        it MUST raise."""
        ...

    def read_file(self, file: GitLabFile) -> SourceDoc | None:
        """Read one file. ``None`` when it could not be read after retries (unread: its old
        object is kept and the export is incomplete, F3). Raises
        ``common.engine.PermanentDocumentError`` when it is not UTF-8 or over 1 MB (D-61)."""
        ...
