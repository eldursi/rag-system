"""The persisted sync state: 1 layout for every source (``engine.encode_state``, ``decode_state``).

A state that does not parse stops the run (the request is refused): treating it as empty would forget which
documents to mark removed and which exact rows the source owns.
"""
from __future__ import annotations

import json
import unittest

from common import engine
from common.engine import Identifier, HeldBack, StaleScope, StateCorruptError, StateEntry, SyncState
from confluence_export.adapter import ConfluenceAdapter
from gitlab_export.adapter import GitLabAdapter

GITLAB, CONFLUENCE = GitLabAdapter(None), ConfluenceAdapter(None)
INDEXED_PREFIXES = ("gitlab/", "confluence/")  # infra/config.ts INDEXED_PREFIXES

GITLAB_STATE = SyncState(
    entries={
        "gitlab/team/a/x.md": StateEntry("gitlab/team/a/x.md", "b1", "m1", "blob-1", (Identifier("route", "/x"),),
                                         "x.md", "", (Identifier("jira-key", "A-1"),)),
    },
    held_back={"gitlab/team/a/bad.md": HeldBack("gitlab/team/a/bad.md", "blob-2", "not UTF-8", "team/a", "bad.md")},
    stale={"team/b": StaleScope("team/b", "HTTP 404", "2026-11-17T03:00:00Z")},
    cursors={"gitlab/team/a/": {"defaultBranch": "main", "sha": "s1"}},
)
CONFLUENCE_STATE = SyncState(
    entries={"confluence/ENG/1.html": StateEntry("confluence/ENG/1.html", "b1", "m1", "3", (), "Runbook", "p0")},
    cursors={"confluence/ENG/": {"spaceId": "99", "deprecated": "1"}, "confluence/OPS/": {"spaceId": "98"}},
)


def payload(adapter, state) -> dict:
    return json.loads(engine.encode_state(state))


def broken(state, change) -> bytes:
    raw = json.loads(engine.encode_state(state))
    change(raw)
    return json.dumps(raw).encode()


class TestRoundTrip(unittest.TestCase):
    def test_each_source_reads_back_what_it_wrote(self):
        for adapter, state in ((GITLAB, GITLAB_STATE), (CONFLUENCE, CONFLUENCE_STATE)):
            with self.subTest(source=adapter.name):
                self.assertEqual(engine.decode_state(adapter, engine.encode_state(state)), state)

    def test_both_sources_write_the_same_layout_and_field_names(self):
        gitlab, confluence = payload(GITLAB, GITLAB_STATE), payload(CONFLUENCE, CONFLUENCE_STATE)
        self.assertEqual(set(gitlab) - {"held_back", "stale"}, set(confluence))
        self.assertEqual(set(next(iter(gitlab["entries"].values()))), set(next(iter(confluence["entries"].values()))))

    def test_held_back_and_stale_records_are_absent_when_empty(self):
        self.assertEqual(set(payload(CONFLUENCE, CONFLUENCE_STATE)), {"version", "entries", "cursors"})

    def test_no_stored_state_is_a_first_run(self):
        self.assertEqual(engine.decode_state(GITLAB, None), SyncState())

    def test_each_state_key_is_its_own_folder_outside_every_indexed_prefix(self):
        for adapter in (GITLAB, CONFLUENCE):
            with self.subTest(source=adapter.name):
                self.assertEqual(adapter.state_key, f"ingestion-state/{adapter.name}/state.json")
                self.assertFalse(adapter.state_key.startswith(INDEXED_PREFIXES))


class TestFailsClosed(unittest.TestCase):
    def test_a_state_that_does_not_parse_fails_closed(self):
        cases = {
            "not JSON": b"{not json",
            "not UTF-8": b"\xff",
            "another version": broken(GITLAB_STATE, lambda p: p.update(version=engine.STATE_VERSION + 1)),
            "no version": broken(GITLAB_STATE, lambda p: p.pop("version")),
            "entries not an object": broken(GITLAB_STATE, lambda p: p.update(entries=[])),
            "entry outside the prefix": broken(GITLAB_STATE, lambda p: p["entries"].update(
                {"confluence/ENG/1.html": p["entries"]["gitlab/team/a/x.md"]})),
            "empty body sha": broken(GITLAB_STATE, lambda p: p["entries"]["gitlab/team/a/x.md"].update(body_sha="")),
            "unknown identifier kind": broken(GITLAB_STATE, lambda p: p["entries"]["gitlab/team/a/x.md"].update(
                claimed=[{"kind": "nope", "value": "x"}])),
            "cursor missing a field": broken(GITLAB_STATE, lambda p: p["cursors"]["gitlab/team/a/"].pop("sha")),
            "cursor with an unknown field": broken(GITLAB_STATE, lambda p: p["cursors"]["gitlab/team/a/"].update(x="1")),
            "held-back record outside the prefix": broken(GITLAB_STATE, lambda p: p["held_back"].update(
                {"confluence/ENG/2.html": p["held_back"]["gitlab/team/a/bad.md"]})),
            "held-back documents under the old name": broken(GITLAB_STATE, lambda p: p.update(
                quarantined=p.pop("held_back"))),
            "malformed stale record": broken(GITLAB_STATE, lambda p: p["stale"].update({"team/b": {"reason": 1}})),
        }
        for name, raw in cases.items():
            with self.subTest(case=name), self.assertRaisesRegex(StateCorruptError, "gitlab sync state.*refusing"):
                engine.decode_state(GITLAB, raw)

    def test_confluence_refuses_identifiers_and_a_wrong_cursor(self):
        for raw in (
            broken(CONFLUENCE_STATE, lambda p: p["entries"]["confluence/ENG/1.html"].update(
                identifiers=[{"kind": "route", "value": "/x"}])),
            broken(CONFLUENCE_STATE, lambda p: p["cursors"]["confluence/ENG/"].update(spaceId="")),
            broken(CONFLUENCE_STATE, lambda p: p["cursors"]["confluence/ENG/"].update(deprecated=7)),
        ):
            with self.assertRaises(StateCorruptError):
                engine.decode_state(CONFLUENCE, raw)
