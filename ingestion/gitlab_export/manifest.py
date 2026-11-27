"""The GitLab sync state and its mapping onto the shared engine's state.

Since ticket 18 (D-77) the sync state, not a per-file hash comparison, decides what changed: per
project it keeps the default branch and HEAD SHA the last good sync read (``projects``), and per
document its blob id (the change token a tree walk diffs against), its body and metadata SHAs (the
engine's I1 write gate) and its indexed identifiers (exact-row ownership). Quarantines keep their
blob id (D-61); stale projects keep their reason and last good sync (D-74). The file keeps its key
and its historical "manifest" name. Only version 4 loads: the readers for versions 2 and 3 (written
before D-77) were removed, because no deployment holds one (D-127); an older version fails closed.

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

# Version 4 (D-77): ``projects`` and a blob id per entry. Any other version is unreadable state and
# must NOT drive a destructive reconciliation (fail closed, D-50).
MANIFEST_VERSION = 4


@dataclass(frozen=True)
class ManifestEntry:
    """The persisted state of one doc, keyed by ``s3_key`` (repo + path: path alone collides
    across repos). ``identifiers`` holds only the identifiers actually indexed for this doc."""

    path: str
    s3_key: str  # the .md object key (metadata file is s3_key + '.metadata.json') AND the manifest key
    body_sha: str  # sha256 of the cleaned Markdown body actually written/embedded
    metadata_sha: str  # sha256 of the .metadata.json bytes
    blob_id: str  # the file's blob id when it was last written
    identifiers: tuple[Identifier, ...] = ()
    claimed: tuple[Identifier, ...] = ()  # identifiers lost in a conflict; absent from the JSON when empty


@dataclass
class Manifest:
    """The persisted GitLab sync state: s3_key -> ManifestEntry, plus the side records."""

    entries: dict[str, ManifestEntry] = field(default_factory=dict)
    quarantined: dict[str, engine.Quarantine] = field(default_factory=dict)  # s3_key -> failed blob (D-61)
    stale: dict[str, engine.StaleScope] = field(default_factory=dict)  # project -> stale record (D-74)
    # project -> {"defaultBranch", "sha"}: what the last good sync of that project read (D-77)
    projects: dict[str, dict[str, str]] = field(default_factory=dict)


def corrupt(detail: str) -> engine.StateCorruptError:
    return engine.StateCorruptError(f"gitlab manifest at {MANIFEST_KEY} {detail}; refusing to sync")


def to_state(manifest: Manifest) -> engine.SyncState:
    """The engine's view of a loaded manifest."""
    return engine.SyncState(
        entries={
            key: engine.StateEntry(
                key=e.s3_key, body_sha=e.body_sha, metadata_sha=e.metadata_sha,
                version=e.blob_id, identifiers=e.identifiers, label=e.path, claimed=e.claimed,
            )
            for key, e in manifest.entries.items()
        },
        quarantined=dict(manifest.quarantined),
        stale=dict(manifest.stale),
        cursors={content.s3_key_for(project, ""): dict(c) for project, c in manifest.projects.items()},
    )


def from_state(state: engine.SyncState) -> Manifest:
    """The manifest to persist."""
    return Manifest(
        entries={
            key: ManifestEntry(
                path=e.label, s3_key=e.key, body_sha=e.body_sha, metadata_sha=e.metadata_sha,
                blob_id=e.version, identifiers=e.identifiers, claimed=e.claimed,
            )
            for key, e in state.entries.items()
        },
        quarantined=dict(state.quarantined),
        stale=dict(state.stale),
        projects={_project_of(prefix): dict(c) for prefix, c in state.cursors.items()},
    )


def _project_of(prefix: str) -> str:
    """``gitlab/<project>/`` -> ``<project>``."""
    return prefix[len(content.S3_PREFIX) + 1 : -1]


def document_for(doc: SourceDoc) -> engine.Document:
    """Render one GitLab doc for the engine: cleaned body, typed metadata file, front-matter
    identifiers, and the doc itself as the exact-row origin."""
    return engine.Document(
        key=content.s3_key_for(doc.repo, doc.path),
        body=content.clean_markdown(doc.content),
        metadata_json=content.build_metadata(doc),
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
        "version": MANIFEST_VERSION,
        "entries": [
            {
                "path": e.path,
                "s3_key": e.s3_key,
                "body_sha": e.body_sha,
                # stored key name kept: renaming it would fail every existing sync state closed (D-127)
                "sidecar_sha": e.metadata_sha,
                "blob_id": e.blob_id,
                "identifiers": [{"kind": i.kind, "value": i.value} for i in e.identifiers],
                **({"claimed": [{"kind": i.kind, "value": i.value} for i in e.claimed]} if e.claimed else {}),
            }
            for e in sorted(manifest.entries.values(), key=lambda x: x.s3_key)
        ],
        "projects": manifest.projects,
        **engine.encode_side_records(engine.SyncState(quarantined=manifest.quarantined, stale=manifest.stale)),
    }
    return json.dumps(payload, sort_keys=True, separators=(",", ":"))


def _identifiers(raw_identifiers) -> tuple[Identifier, ...]:
    """Raises KeyError, TypeError or ValueError on a malformed list, so loading fails closed."""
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
    return ids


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
    if not isinstance(payload, dict) or version != MANIFEST_VERSION:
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
            ids = _identifiers(raw.get("identifiers", []))
            claimed = _identifiers(raw.get("claimed", []))  # optional: a version 4 file before audit #9 lacks it
            if raw["s3_key"] in entries:
                raise ValueError("duplicate S3 key")
            entries[raw["s3_key"]] = ManifestEntry(
                path=raw["path"],
                s3_key=raw["s3_key"],
                body_sha=raw["body_sha"],
                # stored key name kept: renaming it would fail every existing sync state closed (D-127)
                metadata_sha=raw["sidecar_sha"],
                blob_id=raw.get("blob_id", ""),
                identifiers=ids,
                claimed=claimed,
            )
        except (KeyError, TypeError, ValueError) as exc:
            raise corrupt("contains an invalid entry") from exc
    try:
        quarantined, stale = engine.decode_side_records(payload, f"{content.S3_PREFIX}/")
    except ValueError as exc:
        raise corrupt("has an invalid quarantine or stale record") from exc
    raw_projects = payload.get("projects", {})
    if not isinstance(raw_projects, dict) or any(
        not isinstance(c, dict) or any(not isinstance(c.get(f), str) or not c[f] for f in ("defaultBranch", "sha"))
        for c in raw_projects.values()
    ):
        raise corrupt("has an invalid projects record")
    projects = {project: {"defaultBranch": c["defaultBranch"], "sha": c["sha"]} for project, c in raw_projects.items()}
    return Manifest(entries=entries, quarantined=quarantined, stale=stale, projects=projects)
