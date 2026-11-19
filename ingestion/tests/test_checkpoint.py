"""Design 69 v5.3 section 8: the checkpoint inside a scope.

The engine saves the Sync State every ``CHECKPOINT_EVERY_DOCUMENTS`` (200) fetched documents
inside a scope, not only when the scope ends. A call that dies mid-scope keeps every saved
document; the scope keeps its old cursor (none on a first import), so it stays "new" for the next
plan, and the next call fetches only what was not saved.
"""
from __future__ import annotations

import unittest

from common.engine import CHECKPOINT_EVERY_DOCUMENTS
from tests.sync_support import confluence, confluence_page
from tests.test_engine import Store
from tests.test_export_batch import export_batch, held_table, state_of

SPACE = "BIG"


def big_space(kill_at=None):
    return confluence({SPACE: [confluence_page(SPACE, i) for i in range(1, 3_001)]}, kill_at)


class TestCheckpointInsideAScope(unittest.TestCase):
    def test_a_3000_page_space_killed_after_page_1100_resumes_after_page_1000(self):
        self.assertEqual(CHECKPOINT_EVERY_DOCUMENTS, 200)
        store = Store()
        adapter, _ = big_space(kill_at=1_101)
        with self.assertRaises(RuntimeError):
            export_batch(held_table(), adapter, store, [SPACE])
        state = state_of(adapter, store)
        self.assertEqual(len(state.entries), 1_000)  # 5 checkpoints of 200
        self.assertNotIn(f"confluence/{SPACE}/", state.cursors)  # still new for the next plan

        adapter, source = big_space()
        out = export_batch(held_table(), adapter, store, [SPACE])
        self.assertEqual(source.reads, [str(i) for i in range(1_001, 3_001)])
        self.assertTrue(out["complete"])
        self.assertIn(f"confluence/{SPACE}/", state_of(adapter, store).cursors)  # now known


if __name__ == "__main__":
    unittest.main()
