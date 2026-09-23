"""Pure sync planning + manifest (de)serialization - the I1 / freshness decision core.

``plan_sync`` is a pure function: (SourceListing, prior Manifest) -> SyncPlan. No AWS, no clock,
no randomness - so it is exhaustively unit-testable (tests/test_manifest.py) and the orchestrator
(sync.py) just executes the plan.
"""
from __future__ import annotations

import json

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
# the projection once" rather than "fail closed" - see _plan_identifiers (F5).
MANIFEST_VERSION = 3
LEGACY_EXACT_MANIFEST_VERSION = 2
# Anything outside this set is still unreadable state and must NOT drive a destructive
# reconciliation (E3). Widening it is a deliberate compatibility decision, not a default.
SUPPORTED_MANIFEST_VERSIONS = (LEGACY_EXACT_MANIFEST_VERSION, MANIFEST_VERSION)


class ManifestCorruptError(RuntimeError):
    """Raised when persisted sync state cannot safely drive a destructive reconciliation."""


def _plan_identifiers(
    docs: list[SourceDoc],
    by_key: dict[str, DocPlan],
    previous: Manifest,
    seen_keys: frozenset[str],
):
    """Global exact-index plan. An identifier is indexed iff exactly ONE current owner claims it.

    Owners are fetched docs PLUS docs that still exist but we couldn't fetch this run
    (seen-but-unfetched), whose prior identifiers are ``preserved_owners``. An identifier is a
    conflict (dropped, never overwritten) if (a) >1 fetched doc claims it, or (b) a preserved
    owner still holds it while a fetched doc also claims it (Codex re-review High) - we must not
    overwrite a live row pointing at a still-existing doc we merely failed to fetch.

    Puts are DIFFED (Codex re-review Medium): an identifier is re-written only when it is newly
    indexed or its owning doc changed - so an all-unchanged run emits no identifier writes.

    The one exception is a MIGRATION run (F5): when the prior state predates the exact-evidence
    contract, every eligible identifier is rewritten once, because its stored row is a legacy
    title-only one the reader refuses and no ordinary diff would ever touch it. Bodies stay
    SHA-gated, so migrating the projection never re-embeds the corpus."""
    prior_keys: set[str] = set()
    preserved_owners: set[str] = set()  # identifiers owned by seen-but-unfetched docs → untouchable
    for s3_key, entry in previous.entries.items():
        fetched = s3_key in by_key
        still_seen = s3_key in seen_keys
        for ident in entry.identifiers:
            prior_keys.add(ident.key)
            if still_seen and not fetched:
                preserved_owners.add(ident.key)

    # Count claimants per identifier across FETCHED docs.
    claimants: dict[str, list[tuple[Identifier, SourceDoc]]] = {}
    for doc in docs:
        # Exact rows are a second evidence projection, not an escape hatch around the semantic
        # deprecation predicate. Empty documents likewise have no answerable exact evidence.
        if not content.is_exact_eligible(doc):
            continue
        for ident in doc.identifiers:
            claimants.setdefault(ident.key, []).append((ident, doc))

    desired: dict[str, tuple[Identifier, SourceDoc]] = {}
    conflicts = 0
    for key, owners in claimants.items():
        if key in preserved_owners or len(owners) > 1:
            conflicts += 1  # ambiguous → not indexed; existing row left as-is (see deletes below)
            continue
        desired[key] = owners[0]

    # Record, per fetched doc, which of its identifiers are indexed (desired) - for the manifest.
    indexed_per_key: dict[str, list[Identifier]] = {}
    for key, (ident, doc) in desired.items():
        indexed_per_key.setdefault(content.s3_key_for(doc.repo, doc.path), []).append(ident)
    for s3_key, plan in by_key.items():
        by_key[s3_key] = _with_indexed(plan, tuple(indexed_per_key.get(s3_key, ())))

    # PUT only the desired identifiers that are new or whose owning doc changed this run - unless
    # this is a migration run, when every eligible identifier is rewritten once (F5).
    migrating = previous.version < MANIFEST_VERSION
    puts: list[tuple[Identifier, SourceDoc]] = []
    for key, (ident, doc) in desired.items():
        owner_plan = by_key[content.s3_key_for(doc.repo, doc.path)]
        if migrating or key not in prior_keys or owner_plan.write_body or owner_plan.write_sidecar:
            puts.append((ident, doc))

    # DELETE prior-indexed keys no longer desired - but never a preserved owner's key.
    delete_keys = (prior_keys - set(desired.keys())) - preserved_owners
    deletes: list[Identifier] = []
    seen_del: set[str] = set()
    for entry in previous.entries.values():
        for ident in entry.identifiers:
            if ident.key in delete_keys and ident.key not in seen_del:
                deletes.append(ident)
                seen_del.add(ident.key)
    return tuple(puts), tuple(deletes), conflicts


def _with_indexed(plan: DocPlan, indexed: tuple[Identifier, ...]) -> DocPlan:
    return DocPlan(
        doc=plan.doc,
        s3_key=plan.s3_key,
        body=plan.body,
        sidecar=plan.sidecar,
        body_sha=plan.body_sha,
        sidecar_sha=plan.sidecar_sha,
        write_body=plan.write_body,
        write_sidecar=plan.write_sidecar,
        indexed_identifiers=indexed,
    )


def plan_sync(listing: SourceListing, previous: Manifest) -> SyncPlan:
    """Decide, per doc, what to (re)write - and which prior docs to tombstone.

    I1: a doc's .md / sidecar is only marked for write when its SHA differs from the prior
    manifest. Freshness: any s3_key in the prior manifest but absent from ``listing.seen_keys``
    is a deletion/rename → tombstone. Using ``seen_keys`` (not the fetched docs) means a transient
    fetch failure never deletes a doc that still exists (Codex H1)."""
    by_key: dict[str, DocPlan] = {}
    for doc in listing.docs:
        s3_key = content.s3_key_for(doc.repo, doc.path)
        body = content.clean_markdown(doc.content)
        sidecar = content.build_sidecar(doc)
        body_sha = content.content_sha(body)
        sidecar_sha = content.content_sha(sidecar)
        prior = previous.get(s3_key)
        by_key[s3_key] = DocPlan(
            doc=doc,
            s3_key=s3_key,
            body=body,
            sidecar=sidecar,
            body_sha=body_sha,
            sidecar_sha=sidecar_sha,
            write_body=prior is None or prior.body_sha != body_sha,
            write_sidecar=prior is None or prior.sidecar_sha != sidecar_sha,
            indexed_identifiers=(),  # filled by _plan_identifiers
        )

    puts, deletes, conflicts = _plan_identifiers(
        list(listing.docs), by_key, previous, listing.seen_keys
    )

    tombstones = tuple(
        entry for s3_key, entry in previous.entries.items() if s3_key not in listing.seen_keys
    )
    return SyncPlan(
        docs=tuple(by_key.values()),
        tombstones=tombstones,
        identifier_puts=puts,
        identifier_deletes=deletes,
        conflicts=conflicts,
    )


def build_next(plan: SyncPlan, previous: Manifest, listing: SourceListing) -> Manifest:
    """The manifest to persist after a run: new state for every fetched doc, prior state CARRIED
    for docs that still exist but we couldn't fetch (so they aren't tombstoned next run), and
    tombstoned docs dropped."""
    entries: dict[str, ManifestEntry] = {}
    for d in plan.docs:
        entries[d.s3_key] = ManifestEntry(
            path=d.doc.path,
            s3_key=d.s3_key,
            body_sha=d.body_sha,
            sidecar_sha=d.sidecar_sha,
            commit_sha=d.doc.commit_sha,
            identifiers=d.indexed_identifiers,
        )
    for s3_key in listing.seen_keys:
        if s3_key not in entries and s3_key in previous.entries:
            entries[s3_key] = previous.entries[s3_key]  # seen-but-unfetched → preserve as-is
    # Advance the schema version ONLY when this run read the whole source. The version is what
    # closes the migration window (see _plan_identifiers), and a run that could not fetch a file
    # necessarily skipped that file's identifiers - their evidence was not read, so rewriting them
    # from stale state would be wrong. Closing the window anyway would strand those rows at the
    # legacy schema forever, because ordinary diffing never emits a write for an unchanged doc.
    # So an incomplete run keeps the window open and the next complete run finishes the job.
    # Accepted consequence: while a source stays incomplete, each run re-writes the identifiers it
    # COULD read. Those puts are idempotent, bounded by identifier count, and touch no S3 object,
    # so nothing is re-embedded - and such a source is already withholding its watermark (F3).
    version = MANIFEST_VERSION if listing.complete else previous.version
    return Manifest(entries=entries, version=version)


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
                "commit_sha": e.commit_sha,
                "identifiers": [{"kind": i.kind, "value": i.value} for i in e.identifiers],
            }
            for e in sorted(manifest.entries.values(), key=lambda x: x.s3_key)
        ],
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
                commit_sha=raw.get("commit_sha", ""),
                identifiers=ids,
            )
        except (KeyError, TypeError, ValueError) as exc:
            raise ManifestCorruptError(
                f"gitlab manifest at {MANIFEST_KEY} contains an invalid entry; refusing to sync"
            ) from exc
    # Report the version this state was LOADED at - that is the migration signal. Reporting the
    # current version here would silently skip the one run that rewrites legacy exact rows (F5).
    return Manifest(entries=entries, version=version)
