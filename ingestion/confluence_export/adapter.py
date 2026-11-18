"""Confluence as an engine adapter (ticket 27): list changes since the stored state, fetch one page.

Today ``list_changes`` lists every current page in the allowlisted spaces WITH its body
(``expand=body.storage``), so ``fetch`` renders a page that is already in memory. Ticket 18 lists
pages without bodies and fetches only those whose version, space, parent or title changed.

Confluence exports page text only; attachment capture was deleted (D-71).
"""
from __future__ import annotations

import json

from common.engine import (
    Changes, Document, Quarantine, StaleScope, StateEntry, SyncState, readable_text, stored_keys_under,
)

from . import content
from .models import ConfluencePage
from .ports import ConfluenceSource


def _corrupt(detail: str) -> RuntimeError:
    # FAIL CLOSED (Codex review 019f609c, Medium #3): a corrupt manifest must ABORT the run.
    # Treating it as empty would silently forget every tracked object - removed pages
    # would linger in S3 forever and keep being cited (violates F1).
    return RuntimeError(f"confluence manifest at {content.MANIFEST_KEY} {detail}; refusing to sync")


class ConfluenceAdapter:
    name = "confluence"
    state_key = content.MANIFEST_KEY

    def __init__(self, source: ConfluenceSource) -> None:
        self._source = source

    # -- sync state: the existing manifest format ({"pages": {...}}) -------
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
        ):
            raise _corrupt("has an unexpected shape")
        entries: dict[str, StateEntry] = {}
        try:
            for ref, e in parsed.get("pages", {}).items():
                entries[e["key"]] = StateEntry(
                    key=e["key"], body_sha=e.get("sha", ""), sidecar_sha=e.get("sidecar_sha", ""), label=ref
                )
            quarantined = {
                key: Quarantine.from_json(key, raw) for key, raw in parsed.get("quarantined", {}).items()
            }
            stale = {space: StaleScope.from_json(space, raw) for space, raw in parsed.get("stale", {}).items()}
        except (KeyError, TypeError, AttributeError, ValueError) as exc:
            raise _corrupt("has an invalid entry") from exc
        return SyncState(entries=entries, quarantined=quarantined, stale=stale)

    def encode_state(self, state: SyncState) -> bytes:
        manifest: dict = {"pages": {}}
        for e in state.entries.values():
            manifest["pages"][e.label] = {"sha": e.body_sha, "sidecar_sha": e.sidecar_sha, "key": e.key}
        if state.quarantined:  # absent when empty, so a manifest without quarantines is unchanged
            manifest["quarantined"] = {key: q.to_json() for key, q in state.quarantined.items()}
        if state.stale:  # absent when empty, like the quarantine (ticket 07)
            manifest["stale"] = {space: s.to_json() for space, s in state.stale.items()}
        return json.dumps(manifest, sort_keys=True).encode("utf-8")

    # -- the two adapter operations -------------------------------------------------------------
    def list_changes(self, state: SyncState) -> Changes:
        # Fail closed: list_pages never lists part of a space, and raises when no space lists.
        listing = self._source.list_pages()
        refs: dict[str, object] = {content.page_key(p): p for p in listing.pages}
        versions = {key: str(p.version) for key, p in refs.items()}  # the quarantine token (D-61)
        # A stale space keeps every stored page: its keys count as seen (ticket 07).
        kept = stored_keys_under(state, [f"{content.PAGE_PREFIX}{space}/" for space in listing.stale])
        return Changes(
            refs=refs, seen_keys=frozenset(refs) | kept, versions=versions, stale_scopes=dict(listing.stale)
        )

    def fetch(self, ref: ConfluencePage) -> Document:
        # A page over 1 MB is quarantined (D-61); the listing body is already decoded text.
        readable_text(ref.body_html.encode("utf-8"), ref.space, ref.page_id)
        return Document(
            key=content.page_key(ref),
            body=content.page_text(ref),
            sidecar=content.build_page_sidecar(ref),
            label=f"{ref.space}:{ref.page_id}",
        )
