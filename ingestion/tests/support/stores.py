"""In-memory engine ports: the object store and the exact index (zero AWS, ADR-0013)."""
from __future__ import annotations

from common import engine


class Store:
    """The engine's ObjectStore. ``objects`` holds bytes; ``puts`` and ``deletes`` record keys in order."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.puts: list[str] = []
        self.deletes: list[str] = []

    def get(self, key: str) -> bytes | None:
        return self.objects.get(key)

    def put(self, key: str, body: bytes) -> None:
        engine.content_type_for(key)  # the S3 store needs one for every key the engine writes
        self.objects[key] = body
        self.puts.append(key)

    def delete(self, key: str) -> None:
        self.objects.pop(key, None)
        self.deletes.append(key)


class Exact:
    """The engine's ExactIndex: ``rows`` maps an identifier key to the origin the engine handed over."""

    def __init__(self) -> None:
        self.rows: dict[str, object] = {}
        self.puts: list[str] = []
        self.deletes: list[str] = []

    def put_identifier(self, identifier, origin) -> None:
        self.rows[identifier.key] = origin
        self.puts.append(identifier.key)

    def delete_identifier(self, identifier) -> None:
        self.rows.pop(identifier.key, None)
        self.deletes.append(identifier.key)


def stored_state(store: Store, adapter) -> engine.SyncState:
    """The sync state ``adapter`` saved in ``store``."""
    return engine.decode_state(adapter, store.objects[adapter.state_key])
