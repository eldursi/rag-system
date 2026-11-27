"""Confluence as an engine adapter: list what changed since the sync state, fetch one page (D-77).

``list_changes`` lists each allowlisted space's current pages without bodies (REST v2). A page is
fetched only when it has no stored entry under its key (new, or moved from another space: the key
holds the space) or its version, parent or title differs from the stored one, or its ``deprecated``
label was added or removed since the last listing (D-101: a label change keeps the version). A
stored key that no configured space listed (deleted, trashed, archived, restricted or moved to an
unconfigured space) is Tombstoned by the engine. The space id is resolved once and kept as the
space's cursor, with the ids of its pages labelled ``deprecated`` (absent when there are none).

Sync state (``content.MANIFEST_KEY``, format version 2)::

    {"version": 2,
     "spaces": {"<space key>": {"spaceId": "...", "deprecated": "<page id>,<page id>"}},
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
    Changes, Document, StateCorruptError, StateEntry, SyncState, decode_side_records, encode_side_records,
    fail_closed_when_every_scope_is_stale, readable_text, stored_keys_under,
)

from . import content
from .models import PageSummary, SpaceUnreadable
from .ports import ConfluenceSource

STATE_VERSION = 2


def _corrupt(detail: str) -> StateCorruptError:
    # Fail closed (D-50): a corrupt sync state must ABORT the run. Treating it as empty would
    # forget every tracked object - removed pages would linger in S3 and keep being cited (F1).
    return StateCorruptError(f"confluence manifest at {content.MANIFEST_KEY} {detail}; refusing to sync")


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
            or parsed.get("version") != STATE_VERSION
            or not isinstance(parsed.get("spaces", {}), dict)
        ):
            raise _corrupt("has an unexpected shape")
        entries: dict[str, StateEntry] = {}
        try:
            for key, e in parsed.get("pages", {}).items():
                if not key.startswith(content.PAGE_PREFIX):
                    raise ValueError("page key outside the Confluence prefix")
                # stored key name kept: renaming it would fail every existing sync state closed (D-127)
                fields = ("version", "parentId", "title", "sha", "sidecar_sha")
                if any(not isinstance(e.get(f), str) for f in fields):
                    raise ValueError("page record is missing a string field")
                entries[key] = StateEntry(
                    key=key, body_sha=e["sha"], metadata_sha=e["sidecar_sha"], version=e["version"],
                    label=e["title"], parent=e["parentId"],
                )
            cursors = {}
            for space, c in parsed.get("spaces", {}).items():
                if not isinstance(c.get("spaceId"), str) or not c["spaceId"]:
                    raise ValueError("space record has no id")
                cursors[_prefix(space)] = {"spaceId": c["spaceId"]}
                if "deprecated" in c:
                    if not isinstance(c["deprecated"], str):
                        raise ValueError("space record has an invalid deprecated list")
                    cursors[_prefix(space)]["deprecated"] = c["deprecated"]
            quarantined, stale = decode_side_records(parsed, content.PAGE_PREFIX)
        except (KeyError, TypeError, AttributeError, ValueError) as exc:
            raise _corrupt("has an invalid entry") from exc
        return SyncState(entries=entries, quarantined=quarantined, stale=stale, cursors=cursors)

    def encode_state(self, state: SyncState) -> bytes:
        manifest: dict = {
            "version": STATE_VERSION,
            "spaces": {prefix[len(content.PAGE_PREFIX):-1]: dict(c) for prefix, c in state.cursors.items()},
            "pages": {
                e.key: {"version": e.version, "parentId": e.parent, "title": e.label,
                        "sha": e.body_sha, "sidecar_sha": e.metadata_sha}
                for e in state.entries.values()
            },
            **encode_side_records(state),
        }
        return json.dumps(manifest, sort_keys=True).encode("utf-8")

    # -- the two adapter operations -------------------------------------------------------------
    @property
    def scopes(self) -> tuple[str, ...]:
        return tuple(self._source.spaces)

    def scope_prefix(self, space: str) -> str:
        return _prefix(space)

    def list_changes(self, state: SyncState, scopes: tuple[str, ...] | None = None) -> Changes:
        refs: dict[str, PageSummary] = {}
        seen: set[str] = set()
        versions: dict[str, str] = {}
        stale: dict[str, str] = {}
        cursors: dict[str, dict[str, str]] = {}
        for space in self.scopes if scopes is None else scopes:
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
            # D-101: a label added or removed without an edit keeps the version, so compare the
            # labelled ids with the last listing's and fetch every page that flipped.
            labelled = sorted({p.page_id for p in pages if p.deprecated})
            cursors[prefix] = {"spaceId": space_id, **({"deprecated": ",".join(labelled)} if labelled else {})}
            flipped = set(labelled) ^ set(filter(None, (prior or {}).get("deprecated", "").split(",")))
            for page in pages:
                key = content.page_key(page)
                seen.add(key)
                versions[key] = str(page.version)  # the quarantine token (D-61)
                entry = state.entries.get(key)
                if entry is None or (entry.version, entry.parent, entry.label) != (
                    str(page.version), page.parent_id, page.title
                ) or page.page_id in flipped:
                    refs[key] = page
        if scopes is None:  # a batch (design 69) applies the rule to its own scopes in the engine
            fail_closed_when_every_scope_is_stale(self._source.spaces, stale)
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
            metadata_json=content.build_page_metadata(page),
            version=str(page.version),
            label=page.title,
            parent=page.parent_id,
            scope=page.space,
            path=page.page_id,
        )
