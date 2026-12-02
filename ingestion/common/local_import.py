"""Import every project_or_space of an adapter in memory, with no lock: the sample generators in ``../scripts/`` use it.

The same project_or_space path as the Lambda (claim, ``engine.import_batch`` until ``done``), with the checkpoints in
memory instead of S3.
"""
from __future__ import annotations

from . import engine
from .checkpoint_store import CheckpointConflict
from .checkpoint_claim import claim_checkpoint


class MemoryCheckpoints:
    def __init__(self) -> None:
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.writes = 0

    def read(self, project_or_space):
        return self.objects.get(project_or_space, (None, None))

    def write(self, project_or_space, body, etag):
        if self.objects.get(project_or_space, (None, None))[1] != etag:
            raise CheckpointConflict(project_or_space)
        self.writes += 1
        self.objects[project_or_space] = (body, str(self.writes))
        return str(self.writes)


def import_locally(adapter, store) -> engine.ImportResult:
    checkpoints = MemoryCheckpoints()
    complete, excluded, unreadable = True, 0, 0
    for project_or_space in adapter.projects_or_spaces:
        while True:
            claim = claim_checkpoint(checkpoints, project_or_space, "local", "2999-01-01T00:00:00Z")
            out = engine.import_batch(adapter, store, project_or_space, claim, lambda: None)
            if out.status == "done":
                break
        complete, excluded, unreadable = complete and out.result.import_complete, excluded + out.result.excluded, unreadable + out.result.unreadable
    return engine.ImportResult(import_complete=complete, excluded=excluded, unreadable=unreadable)
