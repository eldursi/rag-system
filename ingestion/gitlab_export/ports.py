"""The GitLab source port - the seam that keeps the adapter testable without network calls.

The real implementation is ``gitlab_client.GitLabHttpSource``; tests pass fakes
(``tests/fakes.FakeGitLab``, ``tests/test_change_only_sync.FakeGitLab``). The store, exact-index and
KB ports are the engine's (``common.engine``).
"""
from __future__ import annotations

from typing import Protocol

from .models import Diff, GitLabFile, ProjectHead, SourceDoc

__all__ = ["GitLabSource"]


class GitLabSource(Protocol):
    projects: tuple[str, ...]  # the allowlisted projects (ADR-0010)

    def in_scope(self, path: str) -> bool:
        """True for a ``.md`` file under an allowed path prefix. Restricted paths must never reach
        the engine."""
        ...

    def head(self, project: str) -> ProjectHead:
        """The default branch and its HEAD SHA. Raises ``ProjectUnreadable`` after retries."""
        ...

    def compare(self, project: str, from_sha: str, to_sha: str) -> tuple[Diff, ...] | None:
        """Every path changed between the commits (``straight=true``), or ``None`` when the diff
        could not be had complete (compare failed or ``compare_timeout``): walk the tree."""
        ...

    def list_tree(self, project: str, head: ProjectHead) -> tuple[GitLabFile, ...]:
        """Every in-scope ``.md`` file at ``head`` with its blob id. MUST NOT return a partial
        tree - missing files would be Tombstoned (Codex H1); raises ``ProjectUnreadable``."""
        ...

    def read_file(self, file: GitLabFile) -> SourceDoc | None:
        """Read one file. ``None`` when it could not be read after retries (unread: its old
        object is kept and the export is incomplete, F3). Raises
        ``common.engine.PermanentDocumentError`` when it is not UTF-8 or over 1 MB (D-61)."""
        ...
