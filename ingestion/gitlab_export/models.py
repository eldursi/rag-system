"""Domain data shapes for GitLab export ingestion.

Frozen dataclasses, no AWS/network imports - these flow through the pure planning logic
(``manifest.py``) and the orchestrator (``sync.py``). Vocabulary follows CONTEXT.md /
docs/04_domain_model.md (Tombstone, exact-lookup Identifier, I1 idempotent writes).
"""
from __future__ import annotations

from dataclasses import dataclass, field

from common.engine import Identifier, Quarantine, StaleScope  # the engine owns these (tickets 27, 06, 07)

# Exact-lookup identifier kinds - MUST stay in sync with IdentifierKind in
# src/core/entities/entities.ts ('jira-key' | 'feature-flag' | 'route' | 'service-repo').
# Ingestion only emits identifiers a doc author *declares* in front matter; heuristic
# detection from prose is the classifier's job (ticket #9), not ingestion's - we do not
# invent identifiers here.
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


@dataclass(frozen=True)
class Diff:
    """One entry of ``repository/compare``: paths and flags only; the diff text is not needed."""

    old_path: str
    new_path: str
    new_file: bool = False
    renamed_file: bool = False
    deleted_file: bool = False


class ProjectUnreadable(Exception):
    """A project that could not be read after retries; the adapter marks it stale (ticket 07)."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class GitLabEnumerationError(RuntimeError):
    """Raised when no allowlisted project can be read - fail the whole sync (no tombstoning)."""


@dataclass(frozen=True)
class SourceListing:
    """Result of enumerating GitLab. ``docs`` are the ones whose content we successfully fetched;
    ``seen_keys`` are the s3_keys of EVERY doc the tree listing proved exists (including any whose
    content fetch failed). Tombstoning keys off ``seen_keys`` - never off ``docs`` - so a transient
    per-file fetch error can't masquerade as a deletion (Codex H1). The adapter must raise rather
    than return a partial listing if it cannot enumerate an allowlisted repo at all.

    ``incomplete_keys`` names the preserved-but-unread files: listed in the tree, left at their
    prior S3 state, and NOT represented in ``docs``. Preservation alone is not enough (F3) - the
    run must also declare itself incomplete, because an export that silently succeeds lets the
    retained OLD object be re-indexed with zero document failures and advance the source
    watermark, making stale evidence look fresh past the stale-index threshold (D-75)."""

    docs: tuple[SourceDoc, ...]
    seen_keys: frozenset[str]
    incomplete_keys: frozenset[str] = frozenset()

    @property
    def complete(self) -> bool:
        """True when every listed file was read. The watermark gate keys off this."""
        return not self.incomplete_keys


@dataclass(frozen=True)
class ManifestEntry:
    """Recorded prior state for one doc, keyed in the manifest by ``s3_key`` (repo+path - unique,
    matching S3 identity; path alone collides across repos - Codex H2). Lets the next sync
    SHA-gate writes (I1) and detect deletions (tombstones). ``identifiers`` holds only the
    identifiers that were actually INDEXED for this doc (unique ones), so delete-diffing is exact."""

    path: str
    s3_key: str  # the .md object key (sidecar is s3_key + '.metadata.json') AND the manifest key
    body_sha: str  # sha256 of the cleaned Markdown body actually written/embedded
    sidecar_sha: str  # sha256 of the .metadata.json bytes
    blob_id: str  # the file's blob id when it was last written; "" in a state written before D-77
    identifiers: tuple[Identifier, ...] = ()


@dataclass(frozen=True)
class DocPlan:
    """Per-doc *object-write* decision. ``write_body``/``write_sidecar`` are False when the bytes
    are byte-for-byte unchanged - the I1 win (never rewrite an identical object with a fresh
    timestamp, so the connector never re-embeds an unchanged doc). Identifier writes are planned
    globally at the SyncPlan level, not here (Codex H4)."""

    doc: SourceDoc
    s3_key: str
    body: str  # cleaned Markdown to write (front matter stripped, line endings normalized)
    sidecar: str  # serialized .metadata.json bytes-as-text
    body_sha: str
    sidecar_sha: str
    write_body: bool
    write_sidecar: bool
    indexed_identifiers: tuple[Identifier, ...]  # this doc's identifiers that are unique → indexed

    @property
    def unchanged(self) -> bool:
        return not (self.write_body or self.write_sidecar)


@dataclass(frozen=True)
class SyncPlan:
    docs: tuple[DocPlan, ...]
    tombstones: tuple[ManifestEntry, ...]  # in prior manifest, absent from seen_keys → delete
    # Global exact-index plan: an identifier is indexed iff exactly ONE current doc claims it
    # (Codex H4). Puts only come from successfully-fetched docs; deletes remove prior-indexed keys
    # no longer desired. ``conflicts`` counts identifiers dropped for being claimed by >1 doc.
    identifier_puts: tuple[tuple[Identifier, SourceDoc], ...]
    identifier_deletes: tuple[Identifier, ...]
    conflicts: int
    # The engine plan this GitLab-shaped view was made from; build_next continues from it.
    engine_plan: object = field(default=None, compare=False, repr=False)

    @property
    def changed(self) -> bool:
        # Whether any S3 object or exact row changed (controls manifest rewrite + result flags).
        # NOTE: the StartIngestionJob trigger itself is now UNCONDITIONAL (Codex H3) - see sync.py.
        return (
            any(not d.unchanged for d in self.docs)
            or bool(self.tombstones)
            or bool(self.identifier_puts)
            or bool(self.identifier_deletes)
        )


@dataclass
class Manifest:
    """s3_key -> ManifestEntry. Loaded from / saved to S3 each run.

    ``version`` is the schema version this state was LOADED at (a fresh manifest defaults to the
    current one). It is the migration signal: state written before the exact-evidence contract
    means the DynamoDB rows under it predate `exactEvidenceVersion` and must be rewritten once,
    even for documents nobody edited (F5). See manifest.LEGACY_EXACT_MANIFEST_VERSION.
    """

    entries: dict[str, ManifestEntry] = field(default_factory=dict)
    version: int = 4
    quarantined: dict[str, Quarantine] = field(default_factory=dict)  # s3_key -> failed blob (D-61)
    stale: dict[str, StaleScope] = field(default_factory=dict)  # project -> stale record (D-74)
    # project -> {"defaultBranch", "sha"}: what the last good sync of that project read (D-77)
    projects: dict[str, dict[str, str]] = field(default_factory=dict)

    def get(self, s3_key: str) -> ManifestEntry | None:
        return self.entries.get(s3_key)
