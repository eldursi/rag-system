"""Golden sync state: the exact ``encode_state`` bytes a run sequence leaves.

A dev bucket holds a sync state, so a change to the checkpoint code must give the same bytes for
the same run. Each step below records the encoded state, a SHA-256 over every stored object (key
and bytes) and the exact-index rows. The expected values live in
``tests/fixtures/checkpoint_golden.json``; they were recorded from the engine before the checkpoint
was split into pure functions, and change only with a recorded decision.

Steps: a first sync; an unchanged second run (nothing written, not even the state, I1); a changed and
a removed document with 2 held-back documents whose older version is stored (withdrawn); a stale
scope that keeps a held-back record, with an unread page that keeps its scope's prior cursor; a run
stopped mid-scope (no prior cursor, so none is stored) and its resume; shared exact identifiers.
"""
from __future__ import annotations

import hashlib
import json
import pathlib
import unittest

from common import engine
from common.engine import MAX_DOCUMENT_BYTES
from confluence_export.adapter import ConfluenceAdapter
from gitlab_export.adapter import GitLabAdapter
from gitlab_export.models import Identifier
from tests.support.sources import FakeConfluence, FakeGitLab, confluence_page as page, gitlab_doc
from common.scope_claim import claim_scope
from common.scope_worker import repairer
from tests.support.stores import Exact, Store, stored_state

FIXTURE = pathlib.Path(__file__).parent / "fixtures" / "checkpoint_golden.json"
TOO_BIG = "x" * (MAX_DOCUMENT_BYTES + 1)  # held back: over 1 MB
LAST_SYNC = "2026-11-30T03:00:00Z"


def snapshot(store: Store, exact: Exact | None, adapter) -> dict:
    """``state`` merges the per-scope checkpoints into 1 encoded state: the same bytes the single sync
    state object held before the per-scope split (spec 3.1), so the fixture still pins them."""
    objects = hashlib.sha256()
    for key in sorted(store.objects):
        objects.update(key.encode("utf-8") + b"\0" + store.objects[key] + b"\0")
    return {
        "state": engine.encode_state(stored_state(store, adapter)).decode("utf-8"),
        "objects": objects.hexdigest(),
        "rows": [list(row) for row in sorted(exact.rows)] if exact is not None else [],
    }


def run(adapter, store, exact, last_sync="", checkpoint_every=engine.CHECKPOINT_EVERY_DOCUMENTS):
    """Every scope, in allowlist order, until ``done``; a claim left by a killed call has expired."""
    for scope in adapter.scopes:
        while True:
            claim = claim_scope(store.checkpoints, scope, "golden", "2999-01-01T00:00:00Z", stopped=lambda _: True)
            if claim.needs_repair:
                claim.repair(repairer(adapter, store, exact, claim, lambda: None))
            out = engine.export_scope(adapter, store, exact, scope, claim, lambda: None, last_sync=last_sync,
                                      checkpoint_every=checkpoint_every)
            if out.status == "done":
                break


def confluence_steps() -> tuple[dict, list[list[str]]]:
    """The Confluence sequence: each step's snapshot, and the puts of each step."""
    store, steps, puts = Store(), {}, []

    def step(name, source, last_sync=""):
        store.puts.clear()
        run(ConfluenceAdapter(source), store, None, last_sync)
        steps[name] = snapshot(store, None, ConfluenceAdapter(None))
        puts.append(list(store.puts))

    first = {"ENG": [page(1, "ENG"), page(2, "ENG"), page(3, "ENG")], "OPS": [page(10, "OPS"), page(11, "OPS")]}
    step("confluence-first-sync", FakeConfluence(first))
    step("confluence-unchanged", FakeConfluence(first))
    changed = {
        "ENG": [page(1, "ENG", version=2), page(2, "ENG", version=2, body=TOO_BIG)],  # page 3 removed
        "OPS": [page(10, "OPS"), page(11, "OPS", version=2, body=TOO_BIG)],
    }
    step("confluence-changed-removed-withdrawn", FakeConfluence(changed))
    stale = FakeConfluence({
        "ENG": [page(1, "ENG", version=2, deprecated=True), page(2, "ENG", version=2, body=TOO_BIG), page(4, "ENG")],
        "OPS": changed["OPS"],
    })
    stale.failing, stale.unread = {"OPS"}, {"4"}
    step("confluence-stale-scope-and-unread", stale, LAST_SYNC)
    return steps, puts


def interrupted_steps() -> dict:
    """A first import of 1 space stopped inside the scope, then resumed."""
    store, steps = Store(), {}
    pages = {"BIG": [page(i, "BIG") for i in range(1, 8)]}
    try:
        run(ConfluenceAdapter(FakeConfluence(pages, kill_at=6)), store, None, checkpoint_every=2)
    except RuntimeError:
        pass
    steps["interrupted-mid-scope"] = snapshot(store, None, ConfluenceAdapter(None))
    run(ConfluenceAdapter(FakeConfluence(pages)), store, None, checkpoint_every=2)
    steps["interrupted-resumed"] = snapshot(store, None, ConfluenceAdapter(None))
    return steps


def gitlab_steps() -> dict:
    """Shared exact identifiers, removal, and an unread file in another scope."""
    store, exact, steps = Store(), Exact(), {}
    x, z = Identifier("route", "/x"), Identifier("jira-key", "Z-1")
    a, b, c = gitlab_doc("a.md", ids=(z,)), gitlab_doc("b.md", ids=(x,)), gitlab_doc("c.md", ids=(x,))
    run(GitLabAdapter(FakeGitLab([a, b, c, gitlab_doc("d.md", repo="s")])), store, exact)
    steps["gitlab-conflict"] = snapshot(store, exact, GitLabAdapter(None))
    a2 = gitlab_doc("a.md", body="new", ids=(z,))
    second = FakeGitLab([a2, b, gitlab_doc("d.md", repo="s")], unread=("gitlab/s/e.md",))
    run(GitLabAdapter(second), store, exact)
    steps["gitlab-loser-removed-and-unread"] = snapshot(store, exact, GitLabAdapter(None))
    run(GitLabAdapter(second), store, exact)  # b.md is now the only claimant of route#/x
    steps["gitlab-reclaimed"] = snapshot(store, exact, GitLabAdapter(None))
    return steps


def all_steps() -> dict:
    steps, _ = confluence_steps()
    return {**steps, **interrupted_steps(), **gitlab_steps()}


class TestGoldenSyncState(unittest.TestCase):
    def test_every_step_gives_the_recorded_bytes(self):
        expected = json.loads(FIXTURE.read_text(encoding="utf-8"))
        actual = all_steps()
        self.assertEqual(sorted(actual), sorted(expected))
        for name, want in expected.items():
            with self.subTest(step=name):
                self.assertEqual(actual[name], want)

    def test_an_unchanged_run_writes_nothing_not_even_the_state(self):
        _, puts = confluence_steps()
        self.assertEqual(puts[1], [])


if __name__ == "__main__":  # record the fixture once: python3 -m tests.test_checkpoint_golden
    FIXTURE.write_text(json.dumps(all_steps(), indent=2, sort_keys=True) + "\n", encoding="utf-8")
