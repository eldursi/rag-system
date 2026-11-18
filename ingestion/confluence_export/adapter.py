"""Confluence as an engine adapter (ticket 27): list changes since the stored state, fetch one page.

Today ``list_changes`` lists every current page in the allowlisted spaces WITH its body
(``expand=body.storage``), so ``fetch`` renders a page that is already in memory. Ticket 18 lists
pages without bodies and fetches only those whose version, space, parent or title changed.

Attachment capture (off by default, deleted by ticket 38) rides on the same engine: each captured
attachment is a document under ``confluence-attachments/``. It is downloaded only when its version
or its provenance sidecar changed; in text-only mode the stored attachment state is kept as seen,
so a text-only run never infers that binary evidence was deleted.
"""
from __future__ import annotations

import json

from common.engine import Changes, Document, Quarantine, StateEntry, SyncState, readable_text
from common.hashing import content_sha

from . import content
from .models import CAPTURED_MEDIA_TYPES, ConfluencePage
from .ports import ConfluenceSource


def _corrupt(detail: str) -> RuntimeError:
    # FAIL CLOSED (Codex review 019f609c, Medium #3): a corrupt manifest must ABORT the run.
    # Treating it as empty would silently forget every tracked object - removed pages and
    # attachments would linger in S3 forever and keep being cited (violates F1).
    return RuntimeError(f"confluence manifest at {content.MANIFEST_KEY} {detail}; refusing to sync")


class ConfluenceAdapter:
    name = "confluence"
    state_key = content.MANIFEST_KEY

    def __init__(self, source: ConfluenceSource, capture_attachments: bool = False) -> None:
        self._source = source
        self._capture = capture_attachments

    # -- sync state: the existing manifest format ({"pages": {...}, "attachments": {...}}) -------
    def decode_state(self, raw: bytes | None) -> SyncState:
        if raw is None:
            return SyncState()  # first run: nothing tracked yet
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError) as exc:
            raise _corrupt("is corrupt") from exc
        if (
            not isinstance(parsed, dict)
            or not isinstance(parsed.get("pages", {}), dict)
            or not isinstance(parsed.get("attachments", {}), dict)
        ):
            raise _corrupt("has an unexpected shape")
        entries: dict[str, StateEntry] = {}
        try:
            for ref, e in parsed.get("pages", {}).items():
                entries[e["key"]] = StateEntry(
                    key=e["key"], body_sha=e.get("sha", ""), sidecar_sha=e.get("sidecar_sha", ""), label=ref
                )
            for ref, e in parsed.get("attachments", {}).items():
                entries[e["key"]] = StateEntry(
                    key=e["key"], body_sha=e.get("sha", ""), sidecar_sha=e.get("sidecar_sha", ""),
                    version=str(e.get("version", "")), label=ref,
                )
            quarantined = {
                key: Quarantine.from_json(key, raw) for key, raw in parsed.get("quarantined", {}).items()
            }
        except (KeyError, TypeError, AttributeError, ValueError) as exc:
            raise _corrupt("has an invalid entry") from exc
        return SyncState(entries=entries, quarantined=quarantined)

    def encode_state(self, state: SyncState) -> bytes:
        manifest: dict = {"pages": {}, "attachments": {}}
        for e in state.entries.values():
            if e.key.startswith(content.ATTACHMENT_PREFIX):
                manifest["attachments"][e.label] = {
                    "key": e.key, "sha": e.body_sha, "sidecar_sha": e.sidecar_sha,
                    "version": int(e.version) if e.version.isdigit() else e.version,
                }
            else:
                manifest["pages"][e.label] = {"sha": e.body_sha, "sidecar_sha": e.sidecar_sha, "key": e.key}
        if state.quarantined:  # absent when empty, so a manifest without quarantines is unchanged
            manifest["quarantined"] = {key: q.to_json() for key, q in state.quarantined.items()}
        return json.dumps(manifest, sort_keys=True).encode("utf-8")

    # -- the two adapter operations -------------------------------------------------------------
    def list_changes(self, state: SyncState) -> Changes:
        # Fail closed: list_pages raises on any listing error, before anything is Tombstoned.
        pages = self._source.list_pages()
        refs: dict[str, object] = {content.page_key(p): p for p in pages}
        versions = {key: str(p.version) for key, p in refs.items()}  # the quarantine token (D-61)
        seen = set(refs)
        skipped: list[str] = []
        if not self._capture:
            # Text-only: retain attachment state verbatim, never list, download or Tombstone it.
            seen.update(k for k in state.entries if k.startswith(content.ATTACHMENT_PREFIX))
        else:
            for page in pages:
                for att in self._source.list_attachments(page):
                    if att.media_type not in CAPTURED_MEDIA_TYPES:
                        skipped.append(att.filename)
                        continue
                    key = content.attachment_key(att)
                    seen.add(key)
                    sidecar = content.build_attachment_sidecar(att, page.url, page.deprecated)
                    prior = state.entries.get(key)
                    if prior and prior.version == str(att.version) and prior.sidecar_sha == content_sha(sidecar):
                        continue  # unchanged binary: not downloaded, stored state kept
                    refs[key] = (att, sidecar)
        return Changes(refs=refs, seen_keys=frozenset(seen), skipped=tuple(skipped), versions=versions)

    def fetch(self, ref) -> Document:
        if isinstance(ref, ConfluencePage):
            # A page over 1 MB is quarantined (D-61); the listing body is already decoded text.
            readable_text(ref.body_html.encode("utf-8"), ref.space, ref.page_id)
            return Document(
                key=content.page_key(ref),
                body=content.page_text(ref),
                sidecar=content.build_page_sidecar(ref),
                label=f"{ref.space}:{ref.page_id}",
            )
        att, sidecar = ref
        return Document(
            key=content.attachment_key(att),
            body=self._source.download_attachment(att),
            sidecar=sidecar,
            version=str(att.version),
            label=f"{att.space}:{att.page_id}:{att.attachment_id}",
            attachment=True,
        )
