"""The GitLab sync state and its mapping onto the shared engine's state.

Since ticket 18 (D-77) the sync state, not a per-file hash comparison, decides what changed: per
project it keeps the default branch and HEAD SHA the last good sync read (``projects``), and per
document its blob id (the change token a tree walk diffs against), its body and sidecar SHAs (the
engine's I1 write gate) and its indexed identifiers (exact-row ownership). Quarantines keep their
blob id (D-61); stale projects keep their reason and last good sync (D-74). The file keeps its key
and its historical "manifest" name; versions 2 and 3 (written before D-77) still load and make the
next run walk every project's tree.

The planning itself - SHA gates, Tombstones, exact-index ownership - lives in ``common.engine``
(D-50). This module maps the persisted manifest to and from the engine's ``SyncState`` and renders
a GitLab doc as an engine ``Document``.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field

from common import engine

from . import content
from .models import Identifier, IDENTIFIER_KINDS, SourceDoc

# The manifest is our internal control file. It MUST live OUTSIDE the prefix the KB's S3 connector
# crawls (``gitlab/``), or the connector may try to ingest it. Scope the data source's
# inclusionPrefixes to ``gitlab/`` so this state prefix is never seen.
MANIFEST_KEY = "ingestion-state/gitlab/manifest.json"

# Version 3 marks state whose exact-index rows carry the `exactEvidenceVersion: 1` contract.
# Version 2 is the same entry shape written BEFORE that contract existed, so its rows are the
# legacy title-only ones the reader now refuses. Loading a v2 manifest therefore means "migrate
# the projection once" rather than "fail closed" - see to_state and common.engine (F5).
# Version 4 (D-77) adds ``projects`` and a blob id per entry; a version 3 state has neither, so its
# first run walks every tree and reads every file once (the SHA gate keeps the objects unwritten).
MANIFEST_VERSION = 4
LEGACY_EXACT_MANIFEST_VERSION = 2
# Anything outside this set is still unreadable state and must NOT drive a destructive
# reconciliation (fail closed, D-50). Widening it is a deliberate compatibility decision.
SUPPORTED_MANIFEST_VERSIONS = (LEGACY_EXACT_MANIFEST_VERSION, 3, MANIFEST_VERSION)


@dataclass(frozen=True)
class ManifestEntry:
    """The persisted state of one doc, keyed by ``s3_key`` (repo + path: path alone collides
    across repos). ``identifiers`` holds only the identifiers actually indexed for this doc."""

    path: str
    s3_key: str  # the .md object key (sidecar is s3_key + '.metadata.json') AND the manifest key
    body_sha: str  # sha256 of the cleaned Markdown body actually written/embedded
    sidecar_sha: str  # sha256 of the .metadata.json bytes
    blob_id: str  # the file's blob id when it was last written; "" in a state written before D-77
    identifiers: tuple[Identifier, ...] = ()


@dataclass
class Manifest:
    """The persisted GitLab sync state: s3_key -> ManifestEntry, plus the side records.

    ``version`` is the schema version this state was LOADED at (a fresh manifest defaults to the
    current one). It is the migration signal: state written before the exact-evidence contract
    means the DynamoDB rows under it predate `exactEvidenceVersion` and must be rewritten once,
    even for documents nobody edited (F5). See LEGACY_EXACT_MANIFEST_VERSION.
    """

    entries: dict[str, ManifestEntry] = field(default_factory=dict)
    version: int = MANIFEST_VERSION
    quarantined: dict[str, engine.Quarantine] = field(default_factory=dict)  # s3_key -> failed blob (D-61)
    stale: dict[str, engine.StaleScope] = field(default_factory=dict)  # project -> stale record (D-74)
    # project -> {"defaultBranch", "sha"}: what the last good sync of that project read (D-77)
    projects: dict[str, dict[str, str]] = field(default_factory=dict)


def corrupt(detail: str) -> engine.StateCorruptError:
    return engine.StateCorruptError(f"gitlab manifest at {MANIFEST_KEY} {detail}; refusing to sync")


def to_state(manifest: Manifest) -> engine.SyncState:
    """The engine's view of a loaded manifest. A legacy (v2) manifest opens the exact-row
    rewrite window (F5)."""
    return engine.SyncState(
        entries={
            key: engine.StateEntry(
                key=e.s3_key, body_sha=e.body_sha, sidecar_sha=e.sidecar_sha,
                version=e.blob_id, identifiers=e.identifiers, label=e.path,
            )
            for key, e in manifest.entries.items()
        },
        rewrite_exact_rows=manifest.version <= LEGACY_EXACT_MANIFEST_VERSION,
        quarantined=dict(manifest.quarantined),
        stale=dict(manifest.stale),
        cursors={content.s3_key_for(project, ""): dict(c) for project, c in manifest.projects.items()},
    )


def from_state(state: engine.SyncState) -> Manifest:
    """The manifest to persist. The version advances only when the rewrite window closed, i.e.
    after a complete run: a run that could not read a file kept that file's legacy rows."""
    return Manifest(
        entries={
            key: ManifestEntry(
                path=e.label, s3_key=e.key, body_sha=e.body_sha, sidecar_sha=e.sidecar_sha,
                blob_id=e.version, identifiers=e.identifiers,
            )
            for key, e in state.entries.items()
        },
        version=LEGACY_EXACT_MANIFEST_VERSION if state.rewrite_exact_rows else MANIFEST_VERSION,
        quarantined=dict(state.quarantined),
        stale=dict(state.stale),
        projects={_project_of(prefix): dict(c) for prefix, c in state.cursors.items()},
    )


def _project_of(prefix: str) -> str:
    """``gitlab/<project>/`` -> ``<project>``."""
    return prefix[len(content.S3_PREFIX) + 1 : -1]


def document_for(doc: SourceDoc) -> engine.Document:
    """Render one GitLab doc for the engine: cleaned body, typed sidecar, front-matter
    identifiers, and the doc itself as the exact-row origin."""
    return engine.Document(
        key=content.s3_key_for(doc.repo, doc.path),
        body=content.clean_markdown(doc.content),
        sidecar=content.build_sidecar(doc),
        identifiers=doc.identifiers,
        exact_eligible=content.is_exact_eligible(doc),
        origin=doc,
        version=doc.blob_id,
        label=doc.path,
        scope=doc.repo,
        path=doc.path,
    )


def serialize_manifest(manifest: Manifest) -> str:
    payload = {
        # The manifest's OWN version, not the module constant: an incomplete migration run
        # deliberately persists at the older version to keep the migration window open, and
        # hardcoding the constant here would silently discard that (from_state).
        "version": manifest.version,
        "entries": [
            {
                "path": e.path,
                "s3_key": e.s3_key,
                "body_sha": e.body_sha,
                "sidecar_sha": e.sidecar_sha,
                "blob_id": e.blob_id,
                "identifiers": [{"kind": i.kind, "value": i.value} for i in e.identifiers],
            }
            for e in sorted(manifest.entries.values(), key=lambda x: x.s3_key)
        ],
        "projects": manifest.projects,
        **engine.encode_side_records(engine.SyncState(quarantined=manifest.quarantined, stale=manifest.stale)),
    }
    return json.dumps(payload, sort_keys=True, separators=(",", ":"))


def deserialize_manifest(text: str | None) -> Manifest:
    """Load trusted state, failing closed if a present manifest is malformed.

    A missing object is the only first-run case.  Treating an empty, corrupt, or incompatible
    object as empty would make the next reconciliation lose deletion and exact-index ownership.
    """
    if text is None:
        return Manifest()
    try:
        payload = json.loads(text)
    except (ValueError, TypeError) as exc:
        raise corrupt("is corrupt") from exc

    version = payload.get("version") if isinstance(payload, dict) else None
    if not isinstance(payload, dict) or version not in SUPPORTED_MANIFEST_VERSIONS:
        raise corrupt("has an unsupported shape or version")
    raw_entries = payload.get("entries")
    if not isinstance(raw_entries, list):
        raise corrupt("has an invalid entries collection")

    entries: dict[str, ManifestEntry] = {}
    for raw in raw_entries:
        try:
            if not isinstance(raw, dict):
                raise TypeError("entry is not an object")
            required = ("path", "s3_key", "body_sha", "sidecar_sha")
            if any(not isinstance(raw.get(field), str) or not raw[field] for field in required):
                raise TypeError("entry is missing a required non-empty string")
            if not raw["s3_key"].startswith(f"{content.S3_PREFIX}/"):
                raise ValueError("entry is outside the GitLab S3 prefix")
            raw_identifiers = raw.get("identifiers", [])
            if not isinstance(raw_identifiers, list):
                raise TypeError("identifiers is not a list")
            ids = tuple(
                Identifier(kind=i["kind"], value=i["value"])
                for i in raw_identifiers
            )
            if any(
                not isinstance(i, dict)
                or i["kind"] not in IDENTIFIER_KINDS
                or not isinstance(i["value"], str)
                or not i["value"]
                for i in raw_identifiers
            ):
                raise ValueError("identifier is invalid")
            if raw["s3_key"] in entries:
                raise ValueError("duplicate S3 key")
            entries[raw["s3_key"]] = ManifestEntry(
                path=raw["path"],
                s3_key=raw["s3_key"],
                body_sha=raw["body_sha"],
                sidecar_sha=raw["sidecar_sha"],
                # Before D-77 an entry held its commit SHA instead: "" makes the next walk read it.
                blob_id=raw.get("blob_id", "") if version == MANIFEST_VERSION else "",
                identifiers=ids,
            )
        except (KeyError, TypeError, ValueError) as exc:
            raise corrupt("contains an invalid entry") from exc
    try:
        quarantined, stale = engine.decode_side_records(payload, f"{content.S3_PREFIX}/")
    except ValueError as exc:
        raise corrupt("has an invalid quarantine or stale record") from exc
    raw_projects = payload.get("projects", {}) if version == MANIFEST_VERSION else {}
    if not isinstance(raw_projects, dict) or any(
        not isinstance(c, dict) or any(not isinstance(c.get(f), str) or not c[f] for f in ("defaultBranch", "sha"))
        for c in raw_projects.values()
    ):
        raise corrupt("has an invalid projects record")
    projects = {project: {"defaultBranch": c["defaultBranch"], "sha": c["sha"]} for project, c in raw_projects.items()}
    # Report the version this state was LOADED at - that is the migration signal. Reporting the
    # current version here would silently skip the one run that rewrites legacy exact rows (F5).
    return Manifest(entries=entries, version=version, quarantined=quarantined, stale=stale, projects=projects)
