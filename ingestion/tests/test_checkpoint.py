"""1 project_or_space over several worker calls (spec F2, F4, F5, F9).

The worker checkpoints every ``CHECKPOINT_EVERY`` documents and stops at the time margin with
``more``. A call that dies keeps every saved document and leaves its claim; once that claim has expired,
the next call repairs the torn pairs and fetches only what was not saved. The cursor moves only at the end.
"""
from __future__ import annotations

import json
import unittest
from datetime import datetime, timedelta, timezone

from common import engine
from common.retry import WaitRequired
from common.checkpoint_claim import CheckpointOwned
from common.checkpoint_store import CheckpointConflict
from common.import_worker import CHECKPOINT_EVERY, TIME_MARGIN_MS, import_batch
from confluence_import.adapter import ConfluenceAdapter
from tests.support.sources import FakeConfluence, confluence_page
from tests.support.stores import Store

SPACE = "BIG"
PAGES = 3 * CHECKPOINT_EVERY + 5
NOW = datetime(2026, 12, 2, tzinfo=timezone.utc)
EVENT = {"source": "confluence", "projectOrSpace": SPACE, "owner": "import#run-1"}


class Checkpoints:
    def __init__(self):
        self.body, self.etag, self.revision = None, None, 0

    def read(self, project_or_space):
        return self.body, self.etag

    def write(self, project_or_space, body, etag):
        if etag != self.etag:
            raise CheckpointConflict(project_or_space)
        self.revision += 1
        self.body, self.etag = body, str(self.revision)
        return self.etag

    def state(self):
        return json.loads(self.body)


class Lock:
    def holder(self, source):
        return {"lockOwner": "import#run-1", "lockExpiresAt": "2999-01-01T00:00:00Z"}


class Context:
    """``checkpoints_left`` margin checks pass before the call runs out of time."""

    def __init__(self, name, checkpoints_left=1_000):
        self.aws_request_id, self.left = name, checkpoints_left

    def get_remaining_time_in_millis(self):
        self.left -= 1
        return TIME_MARGIN_MS + 1 if self.left >= 0 else TIME_MARGIN_MS


class WaitOnce(FakeConfluence):
    def __init__(self, pages, wait_at):
        super().__init__(pages)
        self.wait_at = str(wait_at)

    def read_page(self, summary):
        if summary.page_id == self.wait_at:
            self.wait_at = None
            raise WaitRequired(900)
        return super().read_page(summary)


def run(source, store, checkpoints, ctx, now=NOW):
    wiring = type("W", (), {"adapter": ConfluenceAdapter(source), "store": store, "exact": None})()
    return import_batch(EVENT, ctx, "confluence", wiring, Lock(), checkpoints, now=now)


def pages():
    return {SPACE: [confluence_page(i, SPACE) for i in range(1, PAGES + 1)]}


class TestScopeAcrossCalls(unittest.TestCase):
    def test_f4_a_large_scope_loops_more_until_done_without_fetching_twice(self):
        store, checkpoints, source = Store(), Checkpoints(), FakeConfluence(pages())
        statuses = []
        for call in range(10):
            out = run(source, store, checkpoints, Context(f"call-{call}", checkpoints_left=2))
            statuses.append(out["status"])
            if out["status"] == "complete":
                break
            self.assertFalse(checkpoints.state().get("cursors"))  # F9: the cursor waits for the whole project_or_space
        self.assertEqual(statuses[-1], "complete")
        self.assertIn("more", statuses)
        self.assertEqual(out, {"status": "complete", "partial": False})
        self.assertEqual(sorted(source.reads, key=int), [str(i) for i in range(1, PAGES + 1)])
        self.assertNotIn("claim", checkpoints.state())
        self.assertEqual(len(checkpoints.state()["entries"]), PAGES)

    def test_f5_a_long_retry_after_saves_progress_and_returns_retry(self):
        store, checkpoints = Store(), Checkpoints()
        source = WaitOnce(pages(), wait_at=CHECKPOINT_EVERY + 3)
        out = run(source, store, checkpoints, Context("first"))
        self.assertEqual(out, {"status": "retry", "retryAfterSeconds": 900})
        self.assertEqual(len(checkpoints.state()["entries"]), CHECKPOINT_EVERY + 2)
        self.assertNotIn("claim", checkpoints.state())
        out = run(source, store, checkpoints, Context("second"))
        self.assertEqual(out, {"status": "complete", "partial": False})
        self.assertEqual(len(set(source.reads)), PAGES)
        self.assertEqual(len(source.reads), PAGES)

    def test_f2_a_killed_call_is_repaired_after_its_claim_expires(self):
        store, checkpoints = Store(), Checkpoints()
        with self.assertRaises(RuntimeError):
            run(FakeConfluence(pages(), kill_at=CHECKPOINT_EVERY + 3), store, checkpoints, Context("killed"))
        # D-265: no busy answer. The claim is still live, so the call fails; the child records unsafe writes.
        with self.assertRaises(CheckpointOwned):
            run(FakeConfluence(pages()), store, checkpoints, Context("early"))

        later = NOW + timedelta(hours=1)
        source = FakeConfluence(pages())
        out = run(source, store, checkpoints, Context("repair"), now=later)
        self.assertEqual(out, {"status": "complete", "partial": False})
        self.assertNotIn("1", source.reads)  # the saved chunk is not fetched again
        state = checkpoints.state()
        self.assertNotIn("claim", state)
        for key, entry in state["entries"].items():  # every stored pair matches the checkpoint
            self.assertEqual(engine.content_sha(store.objects[key].decode()), entry["body_sha"])


if __name__ == "__main__":
    unittest.main()
