"""``run_sync`` for Confluence: the shared engine with the Confluence adapter.

Same invariants as every source, because the engine owns them: SHA-gated writes (I1), Tombstones
for pages and captured attachments that disappear (F1), a listing error aborts before any
Tombstone (fail closed), and the KB trigger is unconditional (a failed job self-heals).
"""
from __future__ import annotations

from common import engine

from .adapter import ConfluenceAdapter
from .ports import ConfluenceSource


def run_sync(
    *,
    source: ConfluenceSource,
    store: engine.ObjectStore,
    kb: engine.KbSync,
    capture_attachments: bool = False,
) -> engine.SyncResult:
    # Confluence supplies no exact-index identifiers, so the engine needs no exact index.
    return engine.run_sync(ConfluenceAdapter(source, capture_attachments), store, None, kb)
