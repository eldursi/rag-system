"""``run_sync`` for GitLab: the shared engine with the GitLab adapter.

Kept as the GitLab entry point the ingestion tests drive. Those tests pass a text store
(``get_text`` / ``put_text``), so this wraps it in the engine's bytes ``ObjectStore``; the Lambda
handler passes the shared S3 store straight to the engine.
"""
from __future__ import annotations

from common import engine

from .adapter import GitLabAdapter
from .ports import GitLabSource


class _TextStore:
    def __init__(self, store) -> None:
        self._store = store

    def get(self, key: str) -> bytes | None:
        text = self._store.get_text(key)
        return None if text is None else text.encode("utf-8")

    def put(self, key: str, body: bytes) -> None:
        self._store.put_text(key, body.decode("utf-8"), engine.content_type_for(key))

    def delete(self, key: str) -> None:
        self._store.delete(key)


def run_sync(gitlab: GitLabSource, store, exact: engine.ExactIndex, kb: engine.KbSync) -> engine.SyncResult:
    return engine.run_sync(GitLabAdapter(gitlab), _TextStore(store), exact, kb)
