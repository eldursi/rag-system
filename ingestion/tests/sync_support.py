"""Shared doubles for the design 69 exporter actions: invoke ``run_export`` as the sync machines
will, with a fake boto3 session, a fake control table and a fake source wiring."""
from __future__ import annotations

import pathlib
import sys
import types
from unittest import mock

from common.handler import Wiring, run_export
from confluence_export.adapter import ConfluenceAdapter
from confluence_export.models import ConfluencePage, PageSummary
from tests.fakes import export_all
from tests.test_engine import Exact, Store

CONTRACTS = pathlib.Path(__file__).resolve().parents[2] / "contracts"
ENV = {"CONTROL_TABLE_NAME": "control", "SOURCE_LEASE_SECONDS": "14400", "SOURCE_NAME": "gitlab"}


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


def confluence_page(space: str, i: int, version: int = 1) -> ConfluencePage:
    return ConfluencePage(space=space, page_id=f"{i}", title=f"Page {i}", version=version,
                          url=f"https://x.atlassian.net/wiki/spaces/{space}/pages/{i}", body_html=f"<p>{i}</p>")


class FakeSpaces:
    """A Confluence source of several spaces. ``kill_at`` makes the read of that page number raise
    (the Lambda dies there). ``reads`` records each page id read, in order."""

    def __init__(self, pages: dict[str, list[ConfluencePage]], kill_at: int | None = None) -> None:
        self.pages = pages
        self.spaces = tuple(sorted(pages))
        self.kill_at = kill_at
        self.reads: list[str] = []

    def space_id(self, space):
        return f"id-{space}"

    def list_space(self, space, space_id):
        return [PageSummary(p.space, p.page_id, p.version, p.parent_id, p.title) for p in self.pages[space]]

    def read_page(self, summary):
        if self.kill_at is not None and int(summary.page_id) == self.kill_at:
            raise RuntimeError("the Lambda timed out here")
        self.reads.append(summary.page_id)
        return next(p for p in self.pages[summary.space] if p.page_id == summary.page_id)


def confluence(pages: dict[str, list[ConfluencePage]], kill_at=None) -> tuple[ConfluenceAdapter, FakeSpaces]:
    source = FakeSpaces(pages, kill_at)
    return ConfluenceAdapter(source), source
