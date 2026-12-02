"""Run the engine and the exporter actions the way the sync machines do, with in-memory doubles."""
from __future__ import annotations

import importlib.util
import pathlib
import sys
import types
from unittest import mock

from common import engine
from common.handler import Wiring, run_export

from .stores import Exact, Store

ROOT = pathlib.Path(__file__).resolve().parents[3]
CONTRACTS = ROOT / "contracts"
ENV = {"CONTROL_TABLE_NAME": "control", "SOURCE_LOCK_SECONDS": "14400", "SOURCE_NAME": "gitlab"}


class SourceUnavailable(RuntimeError):
    """The simulated ExportSource reports every scope as stale."""


def export_all(adapter, store, exact, last_sync: str = "") -> engine.SyncResult:
    """1 ExportSource execution with no lock check: every allowlisted scope is called until ``done``
    (``engine.export_scope`` under its claim), then ``cleanup_removed_scopes`` removes scopes that left the
    allowlist. Returns the summed result. Checkpoints live in ``store.checkpoints``."""
    from common.cleanup_removed_scopes import cleanup_removed_scopes
    from common.scope_claim import claim_scope
    from common.scope_worker import repairer

    total = engine.SyncResult()
    for scope in adapter.scopes:
        while True:
            # Each call is a later execution: a claim left by a killed call has expired (spec 9.1.3).
            claim = claim_scope(store.checkpoints, scope, "test-call", "2999-01-01T00:00:00Z", stopped=lambda _: True)
            if claim.needs_repair:
                claim.repair(repairer(adapter, store, exact, claim, lambda: None))
            out = engine.export_scope(adapter, store, exact, scope, claim, lambda: None, last_sync=last_sync)
            if out.status == "done":
                break
        r = out.result
        total = engine.SyncResult(
            written=total.written + r.written, marked_removed=total.marked_removed + r.marked_removed,
            export_complete=total.export_complete and r.export_complete, incomplete=total.incomplete + r.incomplete,
            held_back=total.held_back + r.held_back, stale=total.stale + r.stale,
        )
    if adapter.scopes and total.stale == len(adapter.scopes):  # ExportSource's completion fails a source outage
        raise SourceUnavailable(f"cannot list any allowlisted scope of {adapter.name}")
    while cleanup_removed_scopes(adapter, store.checkpoints, store, exact, lambda: None, 500, lambda: False,
                                 "test-cleanup", "2999-01-01T00:00:00Z")["status"] != "done":
        pass
    return total


def export_summary(result: engine.SyncResult) -> dict:
    """The ``export`` a commit receives for a run of 1 batch (what ExportSource's completion state builds)."""
    return {"exportComplete": result.export_complete, "snapshotCapturedAt": "2026-11-18T03:00:00Z",
            "heldBack": result.held_back, "stale": result.stale}


def invoke(table, event, build=None, source="gitlab"):
    """``run_export(event)`` with ``table`` as the control table. ``build(session, retry)`` returns
    the source wiring; the default refuses, so an action that must not export cannot."""
    session = types.SimpleNamespace(resource=lambda _name: types.SimpleNamespace(Table=lambda _t: table))
    boto3 = types.SimpleNamespace(session=types.SimpleNamespace(Session=lambda **_kw: session))

    def refuse(_session, retry=None):
        raise AssertionError("this action must not build the export wiring")

    env = {**ENV, "SOURCE_NAME": source}
    ctx = types.SimpleNamespace(aws_request_id="req-1")
    # In the Lambda the contract file sits in the package root; in this checkout it is in contracts/.
    with mock.patch.dict(sys.modules, {"boto3": boto3}), mock.patch.dict("os.environ", env, clear=True), \
            mock.patch("common.protocol.PACKAGE_ROOT", CONTRACTS):
        return run_export(event, ctx, build or refuse)


def wiring(adapter, store=None, exact=None):
    """A ``build`` that returns this adapter over ``store``; it records the retry policy it got."""
    store = store if store is not None else Store()

    def build(_session, retry=None):
        build.retry = retry
        return Wiring(adapter=adapter, store=store, exact=exact or Exact())

    build.retry = None
    return build


def load_script(name: str):
    """A generator script from ``scripts/`` as a module."""
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module
