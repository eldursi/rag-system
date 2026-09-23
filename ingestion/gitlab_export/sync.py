"""The orchestrator: enumerate → plan → execute (SHA-gated writes, tombstones, exact index) →
persist manifest → trigger KB sync. Depends only on the Protocol ports, so it runs unchanged
against fakes (tests) or boto3/python-gitlab (handler).

Crash-safety: object/index mutations happen before the manifest is saved, so a mid-run failure
leaves the manifest behind reality and the next run re-attempts (at-least-once via idempotent
puts/deletes). The KB sync is triggered UNCONDITIONALLY every run (Codex H3): the managed
incremental sync no-ops on unchanged S3, so a job that FAILED asynchronously self-heals on the
next nightly run rather than leaving the KB permanently stale. We still skip rewriting unchanged
S3 objects (I1) and skip rewriting the manifest when nothing changed.
"""
from __future__ import annotations

import logging

from . import content, manifest as manifest_mod
from .models import SourceListing, SyncResult
from .ports import ExactIndex, GitLabSource, KbSync, ObjectStore

log = logging.getLogger(__name__)

MARKDOWN_CONTENT_TYPE = "text/markdown; charset=utf-8"
JSON_CONTENT_TYPE = "application/json"


def run_sync(
    gitlab: GitLabSource,
    store: ObjectStore,
    exact: ExactIndex,
    kb: KbSync,
) -> SyncResult:
    # State controls tombstones and exact-index ownership, so validate it before even asking the
    # source for a listing. A present-but-corrupt manifest must leave every external system alone.
    prior = manifest_mod.deserialize_manifest(store.get_text(manifest_mod.MANIFEST_KEY))
    # list_documents() MUST raise if it cannot enumerate an allowlisted repo - a partial listing
    # would tombstone real docs (Codex H1). It is allowed to omit individual files it could not
    # fetch, as long as their keys remain in seen_keys and are reported in incomplete_keys (F3).
    listing: SourceListing = gitlab.list_documents()
    plan = manifest_mod.plan_sync(listing, prior)

    written = sidecars_written = unchanged = 0
    for d in plan.docs:
        if d.unchanged:
            unchanged += 1  # I1: identical bytes - no rewrite, no re-embed
            continue
        if d.write_body:
            store.put_text(d.s3_key, d.body, MARKDOWN_CONTENT_TYPE)
            written += 1
        if d.write_sidecar:
            store.put_text(content.sidecar_key(d.s3_key), d.sidecar, JSON_CONTENT_TYPE)
            sidecars_written += 1

    # Exact-index: global plan (deletes never touch a key another doc still owns - Codex H4).
    for ident in plan.identifier_deletes:
        exact.delete_identifier(ident)
    for ident, doc in plan.identifier_puts:
        exact.put_identifier(ident, doc)

    # Tombstones: delete the S3 objects only - the doc's identifier rows are already covered by
    # plan.identifier_deletes (its keys fell out of the desired set).
    for entry in plan.tombstones:
        store.delete(entry.s3_key)
        store.delete(content.sidecar_key(entry.s3_key))

    # Persist the manifest only when something changed (no needless nightly rewrite - I1 hygiene
    # for the manifest object itself). Done before StartIngestionJob; safe because StartIngestionJob is
    # unconditional, so a manifest-write failure simply re-runs next time.
    if plan.changed:
        new_manifest = manifest_mod.build_next(plan, prior, listing)
        store.put_text(
            manifest_mod.MANIFEST_KEY,
            manifest_mod.serialize_manifest(new_manifest),
            JSON_CONTENT_TYPE,
        )

    # Unconditional incremental KB sync - see module docstring (Codex H3).
    kb.start_ingest()

    return SyncResult(
        written=written,
        sidecars_written=sidecars_written,
        tombstoned=len(plan.tombstones),
        unchanged=unchanged,
        identifiers_written=len(plan.identifier_puts),
        identifiers_removed=len(plan.identifier_deletes),
        conflicts=plan.conflicts,
        ingest_triggered=True,
        # F3: carry the source adapter's completeness verdict out to the caller. The writes above
        # are still correct and idempotent; what an incomplete run must not do is let the KB job
        # that re-indexes the RETAINED old objects advance this source's freshness watermark.
        export_complete=listing.complete,
        incomplete=len(listing.incomplete_keys),
    )
