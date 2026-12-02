"""In-memory engine ports: the object store and the exact index (zero AWS, ADR-0013)."""
from __future__ import annotations

from common import engine


class Store:
    """The engine's ObjectStore. ``objects`` holds bytes; ``puts`` and ``deletes`` record keys in order."""

    def __init__(self) -> None:
        self.checkpoints = ScopeCheckpoints()  # the per-scope checkpoint port, separate as in the Lambda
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

    def put_identifier(self, identifier, document_key, origin) -> None:
        self.rows[(identifier.key, document_key)] = origin
        self.puts.append((identifier.key, document_key))

    def delete_identifier(self, identifier, document_key) -> None:
        self.rows.pop((identifier.key, document_key), None)
        self.deletes.append((identifier.key, document_key))


class ScopeCheckpoints:
    """``ScopeCheckpointStore`` in memory: 1 conditional object per scope; the ETag is the write count."""

    def __init__(self) -> None:
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.writes = 0

    def read(self, scope):
        return self.objects.get(scope, (None, None))

    def write(self, scope, body, etag):
        from common.scope_checkpoint_store import CheckpointConflict

        if self.objects.get(scope, (None, None))[1] != etag:
            raise CheckpointConflict(scope)
        self.writes += 1
        self.objects[scope] = (body, str(self.writes))
        return str(self.writes)

    def list_scopes(self):
        yield from sorted(self.objects)

    def delete(self, scope, etag):
        from common.scope_checkpoint_store import CheckpointConflict

        if self.objects.get(scope, (None, None))[1] != etag:
            raise CheckpointConflict(scope)
        del self.objects[scope]


def stored_state(store: Store, adapter) -> engine.SyncState:
    """Every scope checkpoint ``adapter``'s source saved in ``store``, merged into 1 state for assertions."""
    merged = engine.SyncState()
    for body, _ in store.checkpoints.objects.values():
        part = engine.decode_state(adapter, body)
        merged.entries.update(part.entries)
        merged.held_back.update(part.held_back)
        merged.stale.update(part.stale)
        merged.cursors.update(part.cursors)
    return merged


def save_state(store: Store, adapter, state: engine.SyncState) -> None:
    """Write ``state`` as the per-scope checkpoints of ``adapter``'s scopes (a test setting a prior state)."""
    for scope in adapter.scopes:
        prefix = adapter.scope_prefix(scope)
        part = engine.SyncState(
            entries={k: v for k, v in state.entries.items() if k.startswith(prefix)},
            held_back={k: v for k, v in state.held_back.items() if k.startswith(prefix)},
            stale={k: v for k, v in state.stale.items() if k == scope},
            cursors={k: v for k, v in state.cursors.items() if k == prefix},
        )
        store.checkpoints.writes += 1
        store.checkpoints.objects[scope] = (engine.encode_state(part), f"set-{store.checkpoints.writes}")


def checkpoint_bytes(store: Store) -> bytes:
    """Every stored checkpoint, joined: for byte-level checks such as "no heldBack record"."""
    return b"".join(body for body, _ in store.checkpoints.objects.values())
