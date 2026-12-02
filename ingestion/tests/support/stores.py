"""In-memory engine ports: the object store and the checkpoint store (zero AWS, ADR-0013)."""
from __future__ import annotations

from common import engine


class Store:
    """The engine's ObjectStore. ``objects`` holds bytes; ``puts`` and ``deletes`` record keys in order."""

    def __init__(self) -> None:
        self.checkpoints = ScopeCheckpoints()  # the per-project_or_space checkpoint port, separate as in the Lambda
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




class ScopeCheckpoints:
    """``CheckpointStore`` in memory: 1 conditional object per project_or_space; the ETag is the write count."""

    def __init__(self) -> None:
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.writes = 0

    def read(self, project_or_space):
        return self.objects.get(project_or_space, (None, None))

    def write(self, project_or_space, body, etag):
        from common.checkpoint_store import CheckpointConflict

        if self.objects.get(project_or_space, (None, None))[1] != etag:
            raise CheckpointConflict(project_or_space)
        self.writes += 1
        self.objects[project_or_space] = (body, str(self.writes))
        return str(self.writes)

    def list_projects_or_spaces(self):
        yield from sorted(self.objects)

    def delete(self, project_or_space, etag):
        from common.checkpoint_store import CheckpointConflict

        if self.objects.get(project_or_space, (None, None))[1] != etag:
            raise CheckpointConflict(project_or_space)
        del self.objects[project_or_space]


def stored_state(store: Store, adapter) -> engine.ImportCheckpoint:
    """Every project_or_space checkpoint ``adapter``'s source saved in ``store``, merged into 1 state for assertions."""
    merged = engine.ImportCheckpoint()
    for body, _ in store.checkpoints.objects.values():
        part = engine.decode_checkpoint(adapter, body)
        merged.entries.update(part.entries)
        merged.excluded.update(part.excluded)
        merged.unreadable.update(part.unreadable)
        merged.cursors.update(part.cursors)
    return merged


def save_state(store: Store, adapter, state: engine.ImportCheckpoint) -> None:
    """Write ``state`` as the per-project_or_space checkpoints of ``adapter``'s projects_or_spaces (a test setting a prior state)."""
    for project_or_space in adapter.projects_or_spaces:
        prefix = adapter.document_prefix(project_or_space)
        part = engine.ImportCheckpoint(
            entries={k: v for k, v in state.entries.items() if k.startswith(prefix)},
            excluded={k: v for k, v in state.excluded.items() if k.startswith(prefix)},
            unreadable={k: v for k, v in state.unreadable.items() if k == project_or_space},
            cursors={k: v for k, v in state.cursors.items() if k == prefix},
        )
        store.checkpoints.writes += 1
        store.checkpoints.objects[project_or_space] = (engine.encode_checkpoint(part), f"set-{store.checkpoints.writes}")


def checkpoint_bytes(store: Store) -> bytes:
    """Every stored checkpoint, joined: for byte-level checks such as "no heldBack record"."""
    return b"".join(body for body, _ in store.checkpoints.objects.values())
