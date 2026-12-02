"""Confluence as an engine adapter: list what changed since the sync state, fetch one page.

``list_scope`` lists 1 allowlisted space's current pages without bodies (REST v2). A page is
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

from common.engine import Changes, Document, SyncState
from common.retry import WaitRequired

from . import content
from .models import PageSummary
from .ports import ConfluenceSource


class ConfluenceAdapter:
    name = "confluence"
    state_prefix = content.STATE_PREFIX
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

    def list_scope_resumable(self, state: SyncState, space: str, listing: dict | None, should_stop):
        """``(changes, listing, wait_seconds)`` (spec 3.1). ``listing`` holds the space id, the next cursor URL and
        the pages so far; it pauses when ``should_stop()`` says so after a page, or on ``WaitRequired`` (changes
        None). The ``deprecated`` labels are read once the pages are complete; a finished listing gives the changes
        with no request."""
        prefix = self.scope_prefix(space)
        prior = state.cursors.get(prefix)
        if listing is None or listing.get("space") != space:
            space_id = prior["spaceId"] if prior else self._source.space_id(space)
            listing = {"version": 1, "space": space, "spaceId": space_id, "next": None, "pages": [], "finished": False}
        space_id = listing["spaceId"]
        page_of = getattr(self._source, "list_space_page", None)
        if page_of is None:  # a source with no pages (test fakes): the whole space at once
            whole = self._source.list_space(space, space_id)
            listing["pages"] = [[p.page_id, p.version, p.parent_id, p.title] for p in whole]
            listing["deprecated"] = sorted(p.page_id for p in whole if p.deprecated)
            listing["finished"] = True
        while not listing["finished"]:
            try:
                if "listed" not in listing:
                    batch, listing["next"] = page_of(space, space_id, listing["next"])
                    listing["pages"].extend([p.page_id, p.version, p.parent_id, p.title] for p in batch)
                    if listing["next"] is None:
                        listing["listed"] = True
                    elif should_stop():
                        return None, listing, 0
                    continue
                listing["deprecated"] = sorted(self._source.deprecated_ids(space, space_id))
                listing["finished"] = True
            except WaitRequired as wait:
                return None, listing, wait.seconds
        flagged = set(listing["deprecated"])
        pages = [PageSummary(space, pid, version, parent, title, pid in flagged)
                 for pid, version, parent, title in listing["pages"]]
        # A label added or removed without an edit keeps the version, so compare the labelled
        # ids with the last listing's and fetch every page that flipped.
        labelled = sorted({p.page_id for p in pages if p.deprecated})
        cursor = {"spaceId": space_id, **({"deprecated": ",".join(labelled)} if labelled else {})}
        flipped = set(labelled) ^ set(filter(None, (prior or {}).get("deprecated", "").split(",")))
        refs, versions = {}, {}
        for page in pages:
            key = content.page_key(page)
            versions[key] = str(page.version)  # the held-back token
            entry = state.entries.get(key)
            if entry is None or (entry.version, entry.parent, entry.label) != (
                str(page.version), page.parent_id, page.title
            ) or page.page_id in flipped:
                refs[key] = page
        return Changes(refs=refs, seen_keys=frozenset(versions), versions=versions, cursors={prefix: cursor}), listing, 0

    def fetch(self, ref: PageSummary) -> Document | None:
        page = self._source.read_page(ref)
        if page is None:
            return None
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
