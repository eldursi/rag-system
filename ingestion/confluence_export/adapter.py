"""Confluence as an engine adapter: list what changed since the sync state, fetch one page (D-77).

``list_changes`` lists each allowlisted space's current pages without bodies (REST v2). A page is
fetched only when it has no stored entry under its key (new, or moved from another space: the key
holds the space) or its version, parent or title differs from the stored one. A stored key that no
configured space listed (deleted, trashed, archived, restricted or moved to an unconfigured space)
is Tombstoned by the engine. The space id is resolved once and kept as the space's cursor.

Sync state (``content.MANIFEST_KEY``, format version 2)::

    {"version": 2,
     "spaces": {"<space key>": {"spaceId": "..."}},
     "pages": {"confluence/<space key>/<page id>.md":
               {"version": "3", "parentId": "...", "title": "...", "sha": "...", "sidecar_sha": "..."}},
     "quarantined": {...}, "stale": {...}}   # absent when empty (D-61, D-74)

A state written before D-77 (``{"pages": {"<space>:<id>": {"key", "sha", "sidecar_sha"}}}``) still
loads; its pages have no version, so each is fetched once and the SHA gate keeps unchanged objects.

Confluence exports page text only; attachment capture was deleted (D-71).
"""
from __future__ import annotations

import json

from common.engine import (
    Changes, Document, Quarantine, StaleScope, StateEntry, SyncState, readable_text, stored_keys_under,
)

from . import content
from .models import PageSummary, SpaceUnreadable
from .ports import ConfluenceSource

STATE_VERSION = 2


def _corrupt(detail: str) -> RuntimeError:
    # FAIL CLOSED (Codex review 019f609c, Medium #3): a corrupt manifest must ABORT the run.
    # Treating it as empty would silently forget every tracked object - removed pages
    # would linger in S3 forever and keep being cited (violates F1).
    return RuntimeError(f"confluence manifest at {content.MANIFEST_KEY} {detail}; refusing to sync")


def _prefix(space: str) -> str:
    return f"{content.PAGE_PREFIX}{space}/"


class ConfluenceAdapter:
    name = "confluence"
    state_key = content.MANIFEST_KEY

    def __init__(self, source: ConfluenceSource) -> None:
        self._source = source

    # -- sync state -----------------------------------------------------------------------------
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
            or parsed.get("version", STATE_VERSION) != STATE_VERSION
            or not isinstance(parsed.get("spaces", {}), dict)
        ):
            raise _corrupt("has an unexpected shape")
        entries: dict[str, StateEntry] = {}
        try:
            if "version" in parsed:
                for key, e in parsed.get("pages", {}).items():
                    if not key.startswith(content.PAGE_PREFIX):
                        raise ValueError("page key outside the Confluence prefix")
                    fields = ("version", "parentId", "title", "sha", "sidecar_sha")
                    if any(not isinstance(e.get(f), str) for f in fields):
                        raise ValueError("page record is missing a string field")
                    entries[key] = StateEntry(
                        key=key, body_sha=e["sha"], sidecar_sha=e["sidecar_sha"], version=e["version"],
                        label=e["title"], parent=e["parentId"],
                    )
            else:  # written before D-77: no version, so every page is fetched once
                for _ref, e in parsed.get("pages", {}).items():
                    entries[e["key"]] = StateEntry(key=e["key"], body_sha=e.get("sha", ""), sidecar_sha=e.get("sidecar_sha", ""))
            cursors = {}
            for space, c in parsed.get("spaces", {}).items():
                if not isinstance(c.get("spaceId"), str) or not c["spaceId"]:
                    raise ValueError("space record has no id")
                cursors[_prefix(space)] = {"spaceId": c["spaceId"]}
            quarantined = {
                key: Quarantine.from_json(key, raw) for key, raw in parsed.get("quarantined", {}).items()
            }
            stale = {space: StaleScope.from_json(space, raw) for space, raw in parsed.get("stale", {}).items()}
        except (KeyError, TypeError, AttributeError, ValueError) as exc:
            raise _corrupt("has an invalid entry") from exc
        return SyncState(entries=entries, quarantined=quarantined, stale=stale, cursors=cursors)

    def encode_state(self, state: SyncState) -> bytes:
        manifest: dict = {
            "version": STATE_VERSION,
            "spaces": {prefix[len(content.PAGE_PREFIX):-1]: dict(c) for prefix, c in state.cursors.items()},
            "pages": {
                e.key: {"version": e.version, "parentId": e.parent, "title": e.label,
                        "sha": e.body_sha, "sidecar_sha": e.sidecar_sha}
                for e in state.entries.values()
            },
        }
        if state.quarantined:  # absent when empty, so a manifest without quarantines is unchanged
            manifest["quarantined"] = {key: q.to_json() for key, q in state.quarantined.items()}
        if state.stale:  # absent when empty, like the quarantine (ticket 07)
            manifest["stale"] = {space: s.to_json() for space, s in state.stale.items()}
        return json.dumps(manifest, sort_keys=True).encode("utf-8")

    # -- the two adapter operations -------------------------------------------------------------
    def list_changes(self, state: SyncState) -> Changes:
        refs: dict[str, PageSummary] = {}
        seen: set[str] = set()
        versions: dict[str, str] = {}
        stale: dict[str, str] = {}
        cursors: dict[str, dict[str, str]] = {}
        for space in self._source.spaces:
            prefix = _prefix(space)
            prior = state.cursors.get(prefix)
            try:
                space_id = prior["spaceId"] if prior else self._source.space_id(space)
                pages = self._source.list_space(space, space_id)
            except SpaceUnreadable as exc:
                # Ticket 07: a stale space keeps every stored page.
                stale[space] = exc.reason
                seen |= stored_keys_under(state, [prefix])
                if prior:
                    cursors[prefix] = prior
                continue
            cursors[prefix] = {"spaceId": space_id}
            for page in pages:
                key = content.page_key(page)
                seen.add(key)
                versions[key] = str(page.version)  # the quarantine token (D-61)
                entry = state.entries.get(key)
                if entry is None or (entry.version, entry.parent, entry.label) != (
                    str(page.version), page.parent_id, page.title
                ):
                    refs[key] = page
        if self._source.spaces and len(stale) == len(self._source.spaces):
            # Fail closed: an API outage must never mass-delete the corpus.
            raise RuntimeError(f"cannot list any allowlisted Confluence space: {stale}")
        return Changes(
            refs=refs, seen_keys=frozenset(seen), versions=versions, stale_scopes=stale, cursors=cursors,
        )

    def fetch(self, ref: PageSummary) -> Document | None:
        page = self._source.read_page(ref)
        if page is None:
            return None
        # A page over 1 MB is quarantined (D-61).
        readable_text(page.body_html.encode("utf-8"), page.space, page.page_id, str(page.version))
        return Document(
            key=content.page_key(page),
            body=content.page_text(page),
            sidecar=content.build_page_sidecar(page),
            version=str(page.version),
            label=page.title,
            parent=page.parent_id,
        )
