"""AWS-free orchestrator for attachment text extraction. Invariants match the exporters:

- Version-gated (I1): an attachment whose version already produced extracted text is skipped —
  BDA is a paid call, so idempotency is also cost control.
- Tombstones (F1): when a captured attachment disappears (its page or the file was removed), the
  extracted text doc + sidecar are deleted so the index drops them on the next sync.
- Fail closed on manifest corruption (Codex 019f609c rule); fail SOFT per attachment — one
  unreadable image must not block the rest of the corpus (failures are reported, retried next run).
- The KB sync trigger is unconditional.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Protocol

MANIFEST_KEY = "ingestion-state/attachment-extract-manifest.json"
ATTACHMENT_PREFIX = "confluence-attachments/"
EXTRACT_PREFIX = "confluence/"  # extracted text lands INSIDE the indexed prefix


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


@dataclass
class ExtractResult:
    extracted: int = 0
    unchanged: int = 0
    tombstoned: int = 0
    failed: list[str] = field(default_factory=list)
    ingest_triggered: bool = False


class AttachmentCatalog(Protocol):
    def list_captured(self) -> list[CapturedAttachment]:
        """All captured attachments (from their sidecars). MUST raise on listing failure."""
        ...


class TextExtractor(Protocol):
    def extract(self, attachment: CapturedAttachment) -> str:
        """Extracted text for one attachment. Raises on failure (caller fails soft per item)."""
        ...


class ObjectStore(Protocol):
    def get(self, key: str) -> bytes | None: ...

    def put(self, key: str, body: bytes) -> None: ...

    def delete(self, key: str) -> None: ...


class KbSync(Protocol):
    def start_ingest(self) -> None: ...


def extracted_doc_key(att: CapturedAttachment) -> str:
    return f"{EXTRACT_PREFIX}{att.space}/attachments/{att.attachment_id}.md"


def build_sidecar(att: CapturedAttachment) -> str:
    """Typed metadataAttributes so citations resolve to the SOURCE PAGE (url) with the image
    filename as the title — a user clicking the citation lands on the page holding the image."""
    attributes = {
        "source": "confluence-attachment-extract",
        "space": att.space,
        "page_id": att.page_id,
        "attachment_id": att.attachment_id,
        "version": att.version,
        "url": att.page_url,
        "title": att.filename,
    }
    typed = {k: {"value": {"type": "STRING", "stringValue": v}} for k, v in attributes.items()}
    return json.dumps({"metadataAttributes": typed}, sort_keys=True, separators=(",", ":"))


def _load_manifest(store: ObjectStore) -> dict:
    raw = store.get(MANIFEST_KEY)
    if raw is None:
        return {}
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as e:
        # Fail closed: forgetting tracked extractions would strand stale text in the index (F1).
        raise RuntimeError(f"attachment-extract manifest is corrupt; refusing to run: {e}") from e
    if not isinstance(parsed, dict):
        raise RuntimeError("attachment-extract manifest has an unexpected shape; refusing to run")
    return parsed


def run_extract(
    *,
    catalog: AttachmentCatalog,
    extractor: TextExtractor,
    store: ObjectStore,
    kb: KbSync,
    max_per_run: int = 20,
) -> ExtractResult:
    result = ExtractResult()
    captured = catalog.list_captured()  # raises on failure (fail closed, before tombstones)
    prior = _load_manifest(store)
    next_manifest: dict = {}
    changed = False
    budget = max_per_run  # BDA is paid + slow; bound each nightly run, manifest carries progress

    for att in captured:
        ref = f"{att.space}:{att.page_id}:{att.attachment_id}"
        doc_key = extracted_doc_key(att)
        prior_entry = prior.get(ref)
        if prior_entry and prior_entry.get("version") == att.version:
            next_manifest[ref] = prior_entry
            result.unchanged += 1
            continue
        if budget <= 0:
            # Out of budget this run: keep the PRIOR state (if any) so nothing is tombstoned,
            # and leave the attachment unprocessed — next night's run picks it up.
            if prior_entry:
                next_manifest[ref] = prior_entry
            continue
        budget -= 1
        try:
            text = extractor.extract(att)
        except Exception as e:  # noqa: BLE001 - fail SOFT per attachment
            result.failed.append(f"{ref}: {e}")
            if prior_entry:
                next_manifest[ref] = prior_entry  # keep serving the old extraction until it heals
            continue
        body = f"# {att.filename}\n\n(Extracted from an attachment on: {att.page_url})\n\n{text}\n"
        store.put(doc_key, body.encode("utf-8"))
        store.put(f"{doc_key}.metadata.json", build_sidecar(att).encode("utf-8"))
        next_manifest[ref] = {"version": att.version, "key": doc_key}
        result.extracted += 1
        changed = True

    # Tombstones: extractions whose source attachment is gone.
    for ref, entry in prior.items():
        if ref not in next_manifest:
            store.delete(entry["key"])
            store.delete(f"{entry['key']}.metadata.json")
            result.tombstoned += 1
            changed = True

    if changed:
        store.put(MANIFEST_KEY, json.dumps(next_manifest, sort_keys=True).encode("utf-8"))

    kb.start_ingest()
    result.ingest_triggered = True
    return result
