"""Run the engine and the importer actions the way the sync machines do, with in-memory doubles."""
from __future__ import annotations

import importlib.util
import pathlib

from common import engine
from common.handler import Wiring

from .stores import Store

ROOT = pathlib.Path(__file__).resolve().parents[3]
CONTRACTS = ROOT / "contracts"


class SourceUnavailable(RuntimeError):
    """The simulated ImportSource reports every project_or_space as unreadable."""


def import_all(adapter, store, last_sync: str = "") -> engine.ImportResult:
    """1 ImportSource execution with no lock check: every allowlisted project_or_space is called until ``done``
    (``engine.import_batch`` under its claim), then ``cleanup_removed_content`` removes projects_or_spaces that left the
    allowlist. Returns the summed result. Checkpoints live in ``store.checkpoints``."""
    from common.cleanup_removed_content import cleanup_removed_content
    from common.checkpoint_claim import claim_checkpoint
    from common.import_worker import repairer

    total = engine.ImportResult()
    for project_or_space in adapter.projects_or_spaces:
        while True:
            # Each call is a later execution: a claim left by a killed call has expired (spec 9.1.3).
            claim = claim_checkpoint(store.checkpoints, project_or_space, "test-call", "2999-01-01T00:00:00Z", stopped=lambda _: True)
            if claim.needs_repair:
                claim.repair(repairer(adapter, store, claim, lambda: None))
            out = engine.import_batch(adapter, store, project_or_space, claim, lambda: None, last_sync=last_sync)
            if out.status == "done":
                break
        r = out.result
        total = engine.ImportResult(
            written=total.written + r.written, marked_removed=total.marked_removed + r.marked_removed,
            import_complete=total.import_complete and r.import_complete, incomplete=total.incomplete + r.incomplete,
            excluded=total.excluded + r.excluded, unreadable=total.unreadable + r.unreadable,
        )
    if adapter.projects_or_spaces and total.unreadable == len(adapter.projects_or_spaces):  # ImportSource's completion fails a source outage
        raise SourceUnavailable(f"cannot list any allowlisted project_or_space of {adapter.name}")
    while cleanup_removed_content(adapter, store.checkpoints, store, lambda: None, 500, lambda: False,
                                 "test-cleanup", "2999-01-01T00:00:00Z")["status"] != "done":
        pass
    return total


def index_request(result: engine.ImportResult, source: str = "gitlab", import_id: str = "run-1") -> dict:
    """The indexing request ImportSource sends after this import (``indexRequest`` in
    contracts/sync-protocol.contract.json): partial while documents were excluded or a project or space
    could not be listed (D-74)."""
    return {"source": source, "importId": import_id, "snapshotCapturedAt": "2026-11-18T03:00:00Z",
            "importComplete": result.import_complete, "partial": result.excluded > 0 or result.unreadable > 0}


def wiring(adapter, store=None):
    """A ``build`` that returns this adapter over ``store``; it records the retry policy it got."""
    store = store if store is not None else Store()

    def build(_session, retry=None):
        build.retry = retry
        return Wiring(adapter=adapter, store=store)

    build.retry = None
    return build


def load_script(name: str):
    """A generator script from ``scripts/`` as a module."""
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module
