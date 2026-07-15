"""AWS-free orchestrator for attachment text extraction. Invariants match the exporters:

- Version-gated (I1): an attachment whose version already produced extracted text — OR a
  terminal no-text verdict — is skipped. BDA is a paid call, so idempotency is cost control.
- Tombstones (F1): when a captured attachment disappears, its extracted doc + sidecar are
  deleted; deletes are SKIPPED for any key the current run still references (Codex 019f60c8
  High #1 — an attachment moving between pages must never delete its own new extraction).
- Checkpointing (Codex High #2): the manifest is written after EVERY successful paid call
  (merged with prior state for unvisited items), so a Lambda timeout can never lose paid work.
- Time budget (Codex High #2): the core stops STARTING jobs when the caller's remaining wall
  clock cannot fit one more (per_job_seconds + safety margin).
- Terminal vs transient failures (Codex Medium #3): TerminalExtractionError (e.g. an image with
  genuinely no text) is RECORDED in the manifest so the same version is never re-billed;
  transient errors fail soft per item and retry naturally next run.
- Fail closed on manifest corruption, per-entry validated (Codex Medium #4).
"""
from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Protocol

from common.metadata import typed_attributes  # shared, source-agnostic typed-metadata builder (slice 5)

MANIFEST_KEY = "ingestion-state/attachment-extract-manifest.json"
ATTACHMENT_PREFIX = "confluence-attachments/"
EXTRACT_PREFIX = "confluence/"  # extracted text lands INSIDE the indexed prefix
_STATUS_NO_TEXT = "no-text"
_SAFETY_MARGIN_SECONDS = 60.0


class TerminalExtractionError(RuntimeError):
    """The attachment version can NEVER yield text (empty image, unsupported content). Recorded
    in the manifest so the paid call is not repeated until the attachment version changes."""


@dataclass(frozen=True)
class CapturedAttachment:
    """One captured attachment, reconstructed from its provenance sidecar."""

    key: str  # S3 key of the raw binary
    space: str
    page_id: str
    attachment_id: str
    filename: str
    media_type: str
    version: str
    page_url: str
    deprecated: bool = False  # inherited from the source page (slice 5); default keeps old sidecars valid


@dataclass
class ExtractResult:
    extracted: int = 0
    unchanged: int = 0
    no_text: int = 0
    tombstoned: int = 0
    deferred: int = 0  # ran out of budget/time; picked up next run
    sidecars_refreshed: int = 0  # metadata-only sidecar rewrites (no re-extraction / no BDA re-bill)
    failed: list[str] = field(default_factory=list)
    ingest_triggered: bool = False


class AttachmentCatalog(Protocol):
    def list_captured(self) -> list[CapturedAttachment]:
        """All captured attachments (from their sidecars). MUST raise on listing failure."""
        ...


class TextExtractor(Protocol):
    def extract(self, attachment: CapturedAttachment) -> str:
        """Extracted text for one attachment. Raises TerminalExtractionError when this version
        can never yield text; any other exception is transient (caller fails soft per item)."""
        ...


class ObjectStore(Protocol):
    def get(self, key: str) -> bytes | None: ...

    def put(self, key: str, body: bytes) -> None: ...

    def delete(self, key: str) -> None: ...


class KbSync(Protocol):
    def start_ingest(self) -> None: ...


def extracted_doc_key(att: CapturedAttachment) -> str:
    # page_id is part of the identity (Codex High #1): an attachment moved between pages gets a
    # NEW doc key, so the old page's tombstone can never delete the new page's extraction.
    return f"{EXTRACT_PREFIX}{att.space}/attachments/{att.page_id}/{att.attachment_id}.md"


def build_sidecar(att: CapturedAttachment) -> str:
    """Typed metadataAttributes so citations resolve to the SOURCE PAGE (url) with the image
    filename as the title — a user clicking the citation lands on the page holding the image.

    Emits ``deprecated`` (slice 5) so every indexed doc carries it and the retrieval de-emphasis
    filter stays reliable — extracted text inherits the source page's deprecation."""
    attributes = {
        "source": "confluence-attachment-extract",
        "space": att.space,
        "page_id": att.page_id,
        "attachment_id": att.attachment_id,
        "version": att.version,
        "url": att.page_url,
        "title": att.filename,
        "deprecated": att.deprecated,
    }
    return json.dumps({"metadataAttributes": typed_attributes(attributes)}, sort_keys=True, separators=(",", ":"))


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _load_manifest(store: ObjectStore) -> dict:
    raw = store.get(MANIFEST_KEY)
    if raw is None:
        return {}
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as e:
        # Fail closed: forgetting tracked extractions would strand stale text in the index (F1)
        # or re-bill every attachment.
        raise RuntimeError(f"attachment-extract manifest is corrupt; refusing to run: {e}") from e
    if not isinstance(parsed, dict):
        raise RuntimeError("attachment-extract manifest has an unexpected shape; refusing to run")
    # Per-entry validation BEFORE any paid call or S3 write (Codex Medium #4).
    seen_keys: set[str] = set()
    for ref, entry in parsed.items():
        if not isinstance(entry, dict) or not isinstance(entry.get("version"), str):
            raise RuntimeError(f"attachment-extract manifest entry {ref!r} is malformed; refusing to run")
        key = entry.get("key")
        status = entry.get("status")
        if status == _STATUS_NO_TEXT:
            if key is not None:
                raise RuntimeError(f"manifest entry {ref!r} mixes no-text status with a key; refusing to run")
            continue
        if not isinstance(key, str) or not key.startswith(EXTRACT_PREFIX):
            raise RuntimeError(f"manifest entry {ref!r} has an invalid key; refusing to run")
        if key in seen_keys:
            raise RuntimeError(f"manifest contains duplicate extracted-doc key {key!r}; refusing to run")
        seen_keys.add(key)
    return parsed


def _checkpoint(store: ObjectStore, prior: dict, next_manifest: dict, visited: set[str]) -> None:
    """Persist progress WITHOUT losing state for refs not yet visited this run — a crash after a
    checkpoint must never cause a re-bill (unvisited entries keep their prior record) and never
    causes deletes (tombstoning only happens after a COMPLETE pass)."""
    merged = {ref: entry for ref, entry in prior.items() if ref not in visited}
    merged.update(next_manifest)
    store.put(MANIFEST_KEY, json.dumps(merged, sort_keys=True).encode("utf-8"))


def run_extract(
    *,
    catalog: AttachmentCatalog,
    extractor: TextExtractor,
    store: ObjectStore,
    kb: KbSync,
    max_per_run: int = 20,
    per_job_seconds: float = 240.0,
    time_remaining: Callable[[], float] | None = None,
) -> ExtractResult:
    result = ExtractResult()
    captured = catalog.list_captured()  # raises on failure (fail closed, before tombstones)
    prior = _load_manifest(store)
    next_manifest: dict = {}
    visited: set[str] = set()
    run_keys: set[str] = set()
    changed = False
    budget = max_per_run  # bound paid calls per run; the manifest carries progress across nights

    for att in captured:
        ref = f"{att.space}:{att.page_id}:{att.attachment_id}"
        doc_key = extracted_doc_key(att)
        if doc_key in run_keys:
            # Two captured attachments resolving to one doc key would silently overwrite each
            # other (Codex High #1) — surface it, keep the first.
            result.failed.append(f"{ref}: duplicate extracted-doc key {doc_key}")
            continue
        visited.add(ref)
        prior_entry = prior.get(ref)
        if prior_entry and prior_entry.get("version") == att.version:
            # Same version → the extracted TEXT is current; NEVER re-run the paid BDA call. But the
            # sidecar METADATA (e.g. the page's deprecated flag) may have changed, so refresh the
            # cheap sidecar if its bytes differ (Codex High) — no re-extraction, no re-bill.
            entry = dict(prior_entry)
            key = entry.get("key")
            if key:  # no-text entries have no extracted doc / sidecar to refresh
                run_keys.add(key)
                sidecar = build_sidecar(att)
                sidecar_sha = _sha(sidecar)
                if entry.get("sidecar_sha") != sidecar_sha:
                    store.put(f"{key}.metadata.json", sidecar.encode("utf-8"))
                    entry["sidecar_sha"] = sidecar_sha
                    result.sidecars_refreshed += 1
                    changed = True
            next_manifest[ref] = entry
            result.unchanged += 1
            continue
        out_of_time = time_remaining is not None and time_remaining() < per_job_seconds + _SAFETY_MARGIN_SECONDS
        if budget <= 0 or out_of_time:
            # Out of budget/wall-clock: keep prior state (never tombstoned), defer the work.
            visited.discard(ref)
            if prior_entry:
                next_manifest[ref] = prior_entry
                visited.add(ref)
                if prior_entry.get("key"):
                    run_keys.add(prior_entry["key"])
            result.deferred += 1
            continue
        budget -= 1
        try:
            text = extractor.extract(att)
        except TerminalExtractionError:
            # This version will NEVER yield text — record it so the paid call is not repeated
            # (Codex Medium #3). Any previously extracted doc for this ref becomes stale below
            # only via the tombstone pass if its key is no longer referenced.
            next_manifest[ref] = {"version": att.version, "status": _STATUS_NO_TEXT}
            result.no_text += 1
            changed = True
            _checkpoint(store, prior, next_manifest, visited)
            continue
        except Exception as e:  # noqa: BLE001 - transient: fail SOFT per attachment
            result.failed.append(f"{ref}: {e}")
            if prior_entry:
                next_manifest[ref] = prior_entry  # keep serving the old extraction until it heals
                if prior_entry.get("key"):
                    run_keys.add(prior_entry["key"])
            continue
        body = f"# {att.filename}\n\n(Extracted from an attachment on: {att.page_url})\n\n{text}\n"
        sidecar = build_sidecar(att)
        store.put(doc_key, body.encode("utf-8"))
        store.put(f"{doc_key}.metadata.json", sidecar.encode("utf-8"))
        # sidecar_sha lets a later run refresh metadata-only changes without re-extracting (Codex High).
        next_manifest[ref] = {"version": att.version, "key": doc_key, "sidecar_sha": _sha(sidecar)}
        run_keys.add(doc_key)
        result.extracted += 1
        changed = True
        # Checkpoint after EVERY successful paid call (Codex High #2): a timeout after this
        # point can never re-bill the work already done.
        _checkpoint(store, prior, next_manifest, visited)

    # Tombstones: extractions whose source attachment is gone. NEVER delete a key the current
    # run still references (Codex High #1), and no-text entries have nothing to delete. Any
    # dropped record changes the manifest even when no object is deleted.
    for ref, entry in prior.items():
        if ref in next_manifest:
            continue
        changed = True
        key = entry.get("key")
        if key and key not in run_keys:
            store.delete(key)
            store.delete(f"{key}.metadata.json")
            result.tombstoned += 1

    if changed:
        store.put(MANIFEST_KEY, json.dumps(next_manifest, sort_keys=True).encode("utf-8"))

    kb.start_ingest()
    result.ingest_triggered = True
    return result
