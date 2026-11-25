"""GitLab records the adapter reads and writes; engine types live in ``common.engine``.

Frozen dataclasses with no AWS or network imports. Vocabulary follows CONTEXT.md.
"""
from __future__ import annotations

from dataclasses import dataclass

from common.engine import Identifier

# Exact-lookup identifier kinds - MUST stay in sync with IdentifierKind in
# src/core/entities/entities.ts ('jira-key' | 'feature-flag' | 'route' | 'service-repo').
# Ingestion only emits identifiers a doc author *declares* in front matter; it never infers
# identifiers from prose.
IDENTIFIER_KINDS = frozenset({"jira-key", "feature-flag", "route", "service-repo"})


@dataclass(frozen=True)
class SourceDoc:
    """One employee-readable Markdown doc fetched from GitLab, before any S3 write."""

    path: str  # repo-relative POSIX path, e.g. "runbooks/deploy.md"
    repo: str  # project path-with-namespace, e.g. "platform/runbooks"
    commit_sha: str  # the GitLab commit the content was read at (provenance, not the I1 gate)
    content: str  # raw Markdown including any front matter
    url: str  # canonical GitLab blob URL - becomes the citation sourceUri
    title: str
    identifiers: tuple[Identifier, ...] = ()
    blob_id: str = ""  # the file's blob id as read: the change token kept in the sync state (D-77)


@dataclass(frozen=True)
class GitLabFile:
    """One allowlisted ``.md`` file to read. A tree entry carries its blob id, so a quarantined or
    unchanged file is skipped without a download (D-61, D-77); a compare reports paths only, so a
    file it lists has no blob id until it is read."""

    repo: str
    path: str
    blob_id: str
    ref: str = ""  # the default branch: the citation URL points at it
    web_url: str = ""  # the project's web URL
    commit: str = ""  # the HEAD SHA the file is read at


@dataclass(frozen=True)
class ProjectHead:
    """A project's default branch and the SHA of its HEAD commit (2 API calls)."""

    branch: str
    sha: str
    web_url: str = ""
    visibility: str = ""  # GitLab `visibility` of the project, from the same GET /projects/:id


@dataclass(frozen=True)
class Diff:
    """One entry of ``repository/compare``: paths and flags only; the diff text is not needed."""

    old_path: str
    new_path: str
    renamed_file: bool = False
    deleted_file: bool = False


class ProjectUnreadable(Exception):
    """A project that could not be read after retries; the adapter marks it stale (ticket 07)."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason
