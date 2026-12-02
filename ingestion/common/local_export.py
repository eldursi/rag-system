"""Export every scope of an adapter in memory, with no lock: the sample generators in ``../scripts/`` use it.

The same scope path as the Lambda (claim, ``engine.export_scope`` until ``done``), with the checkpoints in
memory instead of S3.
"""
from __future__ import annotations

from . import engine
from .scope_checkpoint_store import CheckpointConflict
from .scope_claim import claim_scope


class MemoryCheckpoints:
    def __init__(self) -> None:
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.writes = 0

    def read(self, scope):
        return self.objects.get(scope, (None, None))

    def write(self, scope, body, etag):
        if self.objects.get(scope, (None, None))[1] != etag:
            raise CheckpointConflict(scope)
        self.writes += 1
        self.objects[scope] = (body, str(self.writes))
        return str(self.writes)


def export_locally(adapter, store, exact) -> engine.SyncResult:
    checkpoints = MemoryCheckpoints()
    complete, held_back, stale = True, 0, 0
    for scope in adapter.scopes:
        while True:
            claim = claim_scope(checkpoints, scope, "local", "2999-01-01T00:00:00Z")
            out = engine.export_scope(adapter, store, exact, scope, claim, lambda: None)
            if out.status == "done":
                break
        complete, held_back, stale = complete and out.result.export_complete, held_back + out.result.held_back, stale + out.result.stale
    return engine.SyncResult(export_complete=complete, held_back=held_back, stale=stale)
