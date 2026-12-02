"""A batch killed between a body write and its metadata write (ADR-0022, review finding 7).

The killed export is not ingested (``summarise`` says ``interrupted``), and the next export repairs the
pair before any ingestion: the checkpoint state is written only after every object of the checkpoint,
so the next run still sees the old SHAs and writes both files again."""
from __future__ import annotations

import unittest

from common.protocol import summarise
from tests.support.runs import export_all
from tests.support.sources import FakeAdapter
from tests.support.stores import Exact, Store

STARTED = "2026-11-19T03:00:04.123Z"


class Killed(Exception):
    """Stands in for the Lambda being killed (Sandbox.Timedout)."""


class KillOnMetadata(Store):
    """Dies at the first metadata file write, after the body of the same document was written."""

    def put(self, key, body):
        if key.endswith(".metadata.json"):
            raise Killed(key)
        super().put(key, body)


def batch(killed=False, complete=True):
    return {"index": 0, "complete": complete, "heldBack": 0, "stale": 0, "killed": killed}


class TestInterruptedExport(unittest.TestCase):
    def test_a_killed_batch_makes_the_export_interrupted_so_it_is_not_ingested(self):
        self.assertEqual(summarise(STARTED, [batch(), batch(killed=True, complete=False)]), {"outcome": "interrupted"})

    def test_a_batch_without_a_boolean_killed_is_malformed(self):
        for value in (None, "no", 0):
            self.assertEqual(summarise(STARTED, [{**batch(), "killed": value}]), {"outcome": "failed"})

    def test_the_next_export_repairs_a_body_written_without_its_metadata_file(self):
        v1, v2 = {"x/a.md": "A1", "x/b.md": "B1"}, {"x/a.md": "A2 changed", "x/b.md": "B1"}
        metadata_v2 = {"x/a.md": '{"t":"x/a.md","v":"2"}'}

        # Reference: a clean run of v1, then a clean run of v2.
        clean = Store()
        export_all(FakeAdapter(v1), clean, Exact())
        export_all(FakeAdapter(v2, metadata=metadata_v2), clean, Exact())

        # The same history, but the v2 run dies after the new body of x/a.md, before its metadata file.
        torn = Store()
        export_all(FakeAdapter(v1), torn, Exact())
        objects_v1 = dict(torn.objects)
        killing = KillOnMetadata()
        killing.objects = torn.objects
        with self.assertRaises(Killed):
            export_all(FakeAdapter(v2, metadata=metadata_v2), killing, Exact())
        self.assertNotEqual(torn.objects["x/a.md"], objects_v1["x/a.md"])  # the torn pair: new body...
        self.assertEqual(torn.objects["x/a.md.metadata.json"], objects_v1["x/a.md.metadata.json"])  # ...old metadata
        self.assertEqual(torn.objects["ingestion-state/fake/state.json"], objects_v1["ingestion-state/fake/state.json"])

        # The next export, before any ingestion, ends with exactly the clean objects.
        export_all(FakeAdapter(v2, metadata=metadata_v2), torn, Exact())
        self.assertEqual(torn.objects, clean.objects)


if __name__ == "__main__":
    unittest.main()
