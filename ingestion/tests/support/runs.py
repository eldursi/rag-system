"""Run the engine and the exporter actions the way the sync machines do, with in-memory doubles."""
from __future__ import annotations

import importlib.util
import pathlib
import sys
import types
from unittest import mock

from common import engine
from common.handler import Wiring, run_export
from common.protocol import batch_result, summarise

from .stores import Exact, Store

ROOT = pathlib.Path(__file__).resolve().parents[3]
CONTRACTS = ROOT / "contracts"
ENV = {"CONTROL_TABLE_NAME": "control", "SOURCE_LEASE_SECONDS": "14400", "SOURCE_NAME": "gitlab"}


def export_all(adapter, store, exact, last_sync: str = "") -> engine.SyncResult:
    """Every scope of ``adapter`` as 1 batch, with no lock check."""
    return engine.export_batch(adapter, store, exact, adapter.scopes, lambda: None, last_sync=last_sync)


def export_summary(result: engine.SyncResult) -> dict:
    """The ``export`` a commit receives for a run of 1 batch (``summarise`` over its result)."""
    batch = batch_result(0, result.export_complete, result.quarantined, result.stale)
    return summarise("2026-11-18T03:00:00Z", [batch])["export"]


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
