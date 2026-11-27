"""The checkpoint inside a scope.

The engine saves the sync state every ``CHECKPOINT_EVERY_DOCUMENTS`` fetched documents inside a
scope, not only when the scope ends. A call that dies mid-scope keeps every saved document; the
scope keeps its old cursor (none on a first import), so it stays "new" for the next plan, and the
next call fetches only what was not saved.
"""
from __future__ import annotations

import unittest

from common.engine import CHECKPOINT_EVERY_DOCUMENTS
from confluence_export.adapter import ConfluenceAdapter
from tests.support.runs import invoke, wiring
from tests.support.sources import FakeConfluence, confluence_page
from tests.support.stores import Store, stored_state
from tests.support.tables import held_table

SPACE = "BIG"
SAVED = 5 * CHECKPOINT_EVERY_DOCUMENTS  # the call dies inside the 6th chunk
PAGES = SAVED + 2 * CHECKPOINT_EVERY_DOCUMENTS


def export_big_space(store, kill_at=None):
    source = FakeConfluence({SPACE: [confluence_page(i, SPACE) for i in range(1, PAGES + 1)]}, kill_at=kill_at)
    adapter = ConfluenceAdapter(source)
    event = {"action": "exportBatch", "owner": "export#run-1", "source": "confluence", "index": 0, "scopes": [SPACE]}
    return invoke(held_table("export#run-1", "confluence"), event, wiring(adapter, store), source="confluence"), source


class TestCheckpointInsideAScope(unittest.TestCase):
    def test_a_call_killed_mid_scope_resumes_after_the_last_checkpoint(self):
        store = Store()
        with self.assertRaises(RuntimeError):
            export_big_space(store, kill_at=SAVED + 101)
        state = stored_state(store, ConfluenceAdapter(None))
        self.assertEqual(len(state.entries), SAVED)
        self.assertNotIn(f"confluence/{SPACE}/", state.cursors)  # still new for the next plan

        out, source = export_big_space(store)
        self.assertEqual(source.reads, [str(i) for i in range(SAVED + 1, PAGES + 1)])
        self.assertTrue(out["complete"])
        self.assertIn(f"confluence/{SPACE}/", stored_state(store, ConfluenceAdapter(None)).cursors)  # now known
