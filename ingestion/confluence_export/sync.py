"""The AWS-free Confluence sync orchestrator. Same invariants as the GitLab export:

- I1: content-SHA-gated idempotent writes — an unchanged page/attachment is never rewritten, so
  the KB never re-embeds it.
- F1: pages that disappear from the listing are tombstoned (page .md + sidecar + their captured
  attachments all deleted); a tombstoned doc is never cited.
- Fail closed: a listing error ABORTS the run before any tombstoning — an API hiccup must never
  mass-delete the corpus.
- The KB sync trigger is UNCONDITIONAL (self-heals a previously failed ingestion job).
"""
from __future__ import annotations

import json
from typing import Protocol

from . import content
from .models import CAPTURED_MEDIA_TYPES, ConfluenceAttachment, ConfluencePage, SyncResult


class ConfluenceSource(Protocol):
    def list_pages(self) -> list[ConfluencePage]:
        """All pages in the allowlisted spaces. MUST raise on any listing failure (fail closed)."""
        ...

    def list_attachments(self, page: ConfluencePage) -> list[ConfluenceAttachment]: ...

    def download_attachment(self, att: ConfluenceAttachment) -> bytes: ...


class ObjectStore(Protocol):
    def get(self, key: str) -> bytes | None: ...

    def put(self, key: str, body: bytes) -> None: ...

    def delete(self, key: str) -> None: ...


class KbSync(Protocol):
    def start_ingest(self) -> None: ...


def _load_manifest(store: ObjectStore) -> dict:
    raw = store.get(content.MANIFEST_KEY)
    if raw is None:
        return {"pages": {}, "attachments": {}}  # first run: nothing tracked yet
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as e:
        # FAIL CLOSED (Codex review 019f609c, Medium #3): a corrupt manifest must ABORT the run.
        # Treating it as empty would silently forget every tracked object — removed pages and
        # attachments would linger in S3 forever and keep being cited (violates F1).
        raise RuntimeError(f"confluence manifest at {content.MANIFEST_KEY} is corrupt; refusing to sync: {e}") from e
    if not isinstance(parsed, dict) or not isinstance(parsed.get("pages", {}), dict) or not isinstance(parsed.get("attachments", {}), dict):
        raise RuntimeError(f"confluence manifest at {content.MANIFEST_KEY} has an unexpected shape; refusing to sync")
    return {"pages": dict(parsed.get("pages", {})), "attachments": dict(parsed.get("attachments", {}))}


def run_sync(*, source: ConfluenceSource, store: ObjectStore, kb: KbSync) -> SyncResult:
    result = SyncResult()
    # Fail-closed: list_pages raises on error, aborting BEFORE tombstone computation.
    pages = source.list_pages()
    prior = _load_manifest(store)
    next_manifest: dict = {"pages": {}, "attachments": {}}
    changed = False

    for page in pages:
        key = content.page_key(page)
        text = content.page_text(page)
        sha = content.content_sha(text)
        # Track the sidecar SHA independently of the body SHA (Codex High): metadata-only changes —
        # e.g. a page LABELLED deprecated with no body edit — change the sidecar but not the body,
        # and must still rewrite the sidecar. Mirrors the GitLab exporter's sidecar_sha gate. A
        # sidecar-only change updates KB metadata WITHOUT re-embedding the (unchanged) body.
        sidecar = content.build_page_sidecar(page)
        sidecar_sha = content.content_sha(sidecar)
        page_ref = f"{page.space}:{page.page_id}"
        next_manifest["pages"][page_ref] = {"sha": sha, "sidecar_sha": sidecar_sha, "key": key}
        prior_entry = prior["pages"].get(page_ref) or {}
        body_changed = prior_entry.get("sha") != sha
        sidecar_changed = prior_entry.get("sidecar_sha") != sidecar_sha
        if body_changed:
            store.put(key, text.encode("utf-8"))
            result.written += 1
        else:
            result.unchanged += 1
        if body_changed or sidecar_changed:
            store.put(content.sidecar_key(key), sidecar.encode("utf-8"))
            result.sidecars_written += 1
            changed = True

        for att in source.list_attachments(page):
            if att.media_type not in CAPTURED_MEDIA_TYPES:
                result.skipped_attachments.append(att.filename)
                continue
            att_key = content.attachment_key(att)
            att_ref = f"{page_ref}:{att.attachment_id}"
            # The binary is re-downloaded only on a version change; its provenance sidecar (which
            # carries the page's deprecated flag) is refreshed whenever ITS bytes change, so a
            # page's deprecation propagates to captured attachments too (Codex High).
            att_sidecar = content.build_attachment_sidecar(att, page.url, page.deprecated)
            att_sidecar_sha = content.content_sha(att_sidecar)
            next_manifest["attachments"][att_ref] = {"version": att.version, "sidecar_sha": att_sidecar_sha, "key": att_key}
            prior_att = prior["attachments"].get(att_ref) or {}
            if prior_att.get("version") != att.version:
                store.put(att_key, source.download_attachment(att))
                result.attachments_written += 1
                changed = True
            if prior_att.get("version") != att.version or prior_att.get("sidecar_sha") != att_sidecar_sha:
                store.put(content.sidecar_key(att_key), att_sidecar.encode("utf-8"))
                changed = True

    # Tombstones (F1): anything in the prior manifest that is no longer listed.
    for page_ref, entry in prior["pages"].items():
        if page_ref not in next_manifest["pages"]:
            store.delete(entry["key"])
            store.delete(content.sidecar_key(entry["key"]))
            result.tombstoned += 1
            changed = True
    for att_ref, entry in prior["attachments"].items():
        if att_ref not in next_manifest["attachments"]:
            store.delete(entry["key"])
            store.delete(content.sidecar_key(entry["key"]))
            result.tombstoned += 1
            changed = True

    # Manifest rewrite only on change (I1 hygiene for the manifest object itself).
    if changed:
        store.put(content.MANIFEST_KEY, json.dumps(next_manifest, sort_keys=True).encode("utf-8"))

    # UNCONDITIONAL trigger, exactly like the GitLab export: the managed sync no-ops on an
    # unchanged corpus, and a previously FAILED job self-heals on the next run.
    kb.start_ingest()
    result.ingest_triggered = True
    return result
