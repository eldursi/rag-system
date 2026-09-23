"""Domain data shapes for GitLab export ingestion.

Frozen dataclasses, no AWS/network imports - these flow through the pure planning logic
(``manifest.py``) and the orchestrator (``sync.py``). Vocabulary follows CONTEXT.md /
docs/04_domain_model.md (Tombstone, exact-lookup Identifier, I1 idempotent writes).
"""
from __future__ import annotations

from dataclasses import dataclass, field

# Exact-lookup identifier kinds - MUST stay in sync with IdentifierKind in
# src/core/entities/entities.ts ('jira-key' | 'feature-flag' | 'route' | 'service-repo').
# Ingestion only emits identifiers a doc author *declares* in front matter; heuristic
# detection from prose is the classifier's job (ticket #9), not ingestion's - we do not
# invent identifiers here.
IDENTIFIER_KINDS = frozenset({"jira-key", "feature-flag", "route", "service-repo"})


@dataclass(frozen=True)
class Identifier:
    """A deterministic exact-lookup key, written to the DynamoDB exact index."""

    kind: str
    value: str

    @property
    def key(self) -> str:
        # Composite key - MUST match DynamoExactLookup.identifierKey in
        # src/adapters/dynamo/dynamo-exact-lookup.ts (`${kind}#${value}`), or exact-tier
        # lookups will silently miss everything ingestion writes.
        return f"{self.kind}#{self.value}"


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
    watermark, making stale evidence look fresh past the 28-hour limit."""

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
    commit_sha: str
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


@dataclass(frozen=True)
class SyncResult:
    written: int  # docs whose .md was (re)written
    sidecars_written: int
    tombstoned: int
    unchanged: int  # I1: docs skipped because content was identical
    identifiers_written: int
    identifiers_removed: int
    conflicts: int  # identifiers dropped because >1 doc claimed them
    ingest_triggered: bool
    # F3: did we actually read every file the source listed? Defaulted True so older call sites
    # stay valid, but the exporter always sets it explicitly from the listing.
    export_complete: bool = True
    incomplete: int = 0  # count of preserved-but-unread files


@dataclass
class Manifest:
    """s3_key -> ManifestEntry. Loaded from / saved to S3 each run.

    ``version`` is the schema version this state was LOADED at (a fresh manifest defaults to the
    current one). It is the migration signal: state written before the exact-evidence contract
    means the DynamoDB rows under it predate `exactEvidenceVersion` and must be rewritten once,
    even for documents nobody edited (F5). See manifest.LEGACY_EXACT_MANIFEST_VERSION.
    """

    entries: dict[str, ManifestEntry] = field(default_factory=dict)
    version: int = 3

    def get(self, s3_key: str) -> ManifestEntry | None:
        return self.entries.get(s3_key)
