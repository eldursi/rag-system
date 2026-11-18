"""The GitLab sync state and its mapping onto the shared engine's state.

Since ticket 18 (D-77) the sync state, not a per-file hash comparison, decides what changed: per
project it keeps the default branch and HEAD SHA the last good sync read (``projects``), and per
document its blob id (the change token a tree walk diffs against), its body and sidecar SHAs (the
engine's I1 write gate) and its indexed identifiers (exact-row ownership). Quarantines keep their
blob id (D-61); stale projects keep their reason and last good sync (D-74). The file keeps its key
and its historical "manifest" name; versions 2 and 3 (written before D-77) still load and make the
next run walk every project's tree.

The planning itself - SHA gates, Tombstones, exact-index ownership - lives in ``common.engine``
(ticket 27). This module renders a GitLab doc as an engine ``Document`` and offers ``plan_sync`` /
``build_next`` as GitLab-shaped views of the engine plan for the planning tests.
"""
from __future__ import annotations

import json

from common import engine

from . import content
from .models import (
    DocPlan,
    Identifier,
    IDENTIFIER_KINDS,
    Manifest,
    ManifestEntry,
    SourceDoc,
    SourceListing,
    SyncPlan,
)

# The manifest is our internal control file. It MUST live OUTSIDE the prefix the KB's S3 connector
# crawls (``gitlab/``), or the connector may try to ingest it (Codex M7). Scope the data source's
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
# reconciliation (E3). Widening it is a deliberate compatibility decision, not a default.
SUPPORTED_MANIFEST_VERSIONS = (LEGACY_EXACT_MANIFEST_VERSION, 3, MANIFEST_VERSION)


class ManifestCorruptError(RuntimeError):
    """Raised when persisted sync state cannot safely drive a destructive reconciliation."""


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
    )


def plan_sync(listing: SourceListing, previous: Manifest) -> SyncPlan:
    """The GitLab-shaped view of the engine plan for one listing (pure; used by the planning
    tests). A prior key absent from ``listing.seen_keys`` is a Tombstone; a seen-but-unfetched
    doc is preserved and its identifiers stay untouchable (Codex H1/H4)."""
    plan = engine.plan_sync([document_for(d) for d in listing.docs], to_state(previous), listing.seen_keys)
    return SyncPlan(
        docs=tuple(
            DocPlan(
                doc=d.document.origin, s3_key=d.document.key, body=d.document.body,
                sidecar=d.document.sidecar, body_sha=d.body_sha, sidecar_sha=d.sidecar_sha,
                write_body=d.write_body, write_sidecar=d.write_sidecar,
                indexed_identifiers=d.indexed_identifiers,
            )
            for d in plan.docs
        ),
        tombstones=tuple(previous.entries[t.key] for t in plan.tombstones),
        identifier_puts=tuple((ident, doc.origin) for ident, doc in plan.identifier_puts),
        identifier_deletes=plan.identifier_deletes,
        conflicts=plan.conflicts,
        engine_plan=plan,
    )


def build_next(plan: SyncPlan, previous: Manifest, listing: SourceListing) -> Manifest:
    """The manifest the engine would persist after ``plan``."""
    return from_state(
        engine.next_state(plan.engine_plan, to_state(previous), listing.seen_keys, listing.complete)
    )


def serialize_manifest(manifest: Manifest) -> str:
    payload = {
        # The manifest's OWN version, not the module constant: an incomplete migration run
        # deliberately persists at the older version to keep the migration window open, and
        # hardcoding the constant here would silently discard that (build_next).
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
    }
    if manifest.quarantined:  # absent when empty, so a manifest without quarantines is unchanged
        payload["quarantined"] = {key: q.to_json() for key, q in manifest.quarantined.items()}
    if manifest.stale:  # absent when empty, like the quarantine (ticket 07)
        payload["stale"] = {scope: s.to_json() for scope, s in manifest.stale.items()}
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
        raise ManifestCorruptError(
            f"gitlab manifest at {MANIFEST_KEY} is corrupt; refusing to sync"
        ) from exc

    version = payload.get("version") if isinstance(payload, dict) else None
    if not isinstance(payload, dict) or version not in SUPPORTED_MANIFEST_VERSIONS:
        raise ManifestCorruptError(
            f"gitlab manifest at {MANIFEST_KEY} has an unsupported shape or version; refusing to sync"
        )
    raw_entries = payload.get("entries")
    if not isinstance(raw_entries, list):
        raise ManifestCorruptError(
            f"gitlab manifest at {MANIFEST_KEY} has an invalid entries collection; refusing to sync"
        )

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
            raise ManifestCorruptError(
                f"gitlab manifest at {MANIFEST_KEY} contains an invalid entry; refusing to sync"
            ) from exc
    raw_quarantined = payload.get("quarantined", {})
    try:
        if not isinstance(raw_quarantined, dict):
            raise ValueError("quarantined is not an object")
        if any(not key.startswith(f"{content.S3_PREFIX}/") for key in raw_quarantined):
            raise ValueError("quarantined key is outside the GitLab S3 prefix")
        quarantined = {key: engine.Quarantine.from_json(key, raw) for key, raw in raw_quarantined.items()}
    except ValueError as exc:
        raise ManifestCorruptError(
            f"gitlab manifest at {MANIFEST_KEY} has an invalid quarantine record; refusing to sync"
        ) from exc
    raw_stale = payload.get("stale", {})
    try:
        if not isinstance(raw_stale, dict):
            raise ValueError("stale is not an object")
        stale = {scope: engine.StaleScope.from_json(scope, raw) for scope, raw in raw_stale.items()}
    except ValueError as exc:
        raise ManifestCorruptError(
            f"gitlab manifest at {MANIFEST_KEY} has an invalid stale record; refusing to sync"
        ) from exc
    raw_projects = payload.get("projects", {}) if version == MANIFEST_VERSION else {}
    if not isinstance(raw_projects, dict) or any(
        not isinstance(c, dict) or any(not isinstance(c.get(f), str) or not c[f] for f in ("defaultBranch", "sha"))
        for c in raw_projects.values()
    ):
        raise ManifestCorruptError(
            f"gitlab manifest at {MANIFEST_KEY} has an invalid projects record; refusing to sync"
        )
    projects = {project: {"defaultBranch": c["defaultBranch"], "sha": c["sha"]} for project, c in raw_projects.items()}
    # Report the version this state was LOADED at - that is the migration signal. Reporting the
    # current version here would silently skip the one run that rewrites legacy exact rows (F5).
    return Manifest(entries=entries, version=version, quarantined=quarantined, stale=stale, projects=projects)
