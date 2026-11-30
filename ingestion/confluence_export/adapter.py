"""Confluence as an engine adapter: list what changed since the sync state, fetch one page.

``list_changes`` lists each allowlisted space's current pages without bodies (REST v2). A page is
fetched only when it has no stored entry under its key (new, or moved from another space: the key
holds the space) or its version, parent or title differs from the stored one, or its ``deprecated``
label was added or removed since the last listing (a label change keeps the version). A stored key
that no configured space listed (deleted, trashed, archived, restricted or moved to an unconfigured
space) is marked removed by the engine. The space id is resolved once and kept as the space's cursor,
with the ids of its pages labelled ``deprecated`` (absent when there are none).

The stored state is the engine's (``engine.encode_state``): each page entry keeps its version,
title (``label``) and parent page id (``parent``).
"""
from __future__ import annotations

from common.engine import Changes, ChangesBuilder, Document, ScopeUnreadable, SyncState, readable_text

from . import content
from .models import PageSummary
from .ports import ConfluenceSource


class ConfluenceAdapter:
    name = "confluence"
    state_key = content.STATE_KEY
    key_prefix = content.PAGE_PREFIX
    cursor_fields = ("spaceId",)
    optional_cursor_fields = ("deprecated",)
    identifier_kinds: frozenset[str] = frozenset()  # Confluence supplies no exact-index rows

    def __init__(self, source: ConfluenceSource) -> None:
        self._source = source

    @property
    def scopes(self) -> tuple[str, ...]:
        return tuple(self._source.spaces)

    def scope_prefix(self, space: str) -> str:
        return f"{content.PAGE_PREFIX}{space}/"

    def list_changes(self, state: SyncState, scopes: tuple[str, ...] | None = None) -> Changes:
        out = ChangesBuilder()
        for space in self.scopes if scopes is None else scopes:
            prefix = self.scope_prefix(space)
            prior = state.cursors.get(prefix)
            try:
                space_id = prior["spaceId"] if prior else self._source.space_id(space)
                pages = self._source.list_space(space, space_id)
            except ScopeUnreadable as exc:
                out.keep_stale(state, space, prefix, exc.reason)
                continue
            # A label added or removed without an edit keeps the version, so compare the labelled
            # ids with the last listing's and fetch every page that flipped.
            labelled = sorted({p.page_id for p in pages if p.deprecated})
            out.cursors[prefix] = {"spaceId": space_id, **({"deprecated": ",".join(labelled)} if labelled else {})}
            flipped = set(labelled) ^ set(filter(None, (prior or {}).get("deprecated", "").split(",")))
            for page in pages:
                key = content.page_key(page)
                out.seen.add(key)
                out.versions[key] = str(page.version)  # the held-back token
                entry = state.entries.get(key)
                if entry is None or (entry.version, entry.parent, entry.label) != (
                    str(page.version), page.parent_id, page.title
                ) or page.page_id in flipped:
                    out.refs[key] = page
        return out.build(self.scopes if scopes is None else None)

    def fetch(self, ref: PageSummary) -> Document | None:
        page = self._source.read_page(ref)
        if page is None:
            return None
        # Only the size check: a page over 1 MB raises and is held back.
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
