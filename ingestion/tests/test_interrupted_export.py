"""A batch killed between a body write and its metadata write (ADR-0022, review finding 7).

The killed export is not ingested: ExportSource's native completion state says ``interrupted``, and the
TypeScript tests check that. The next export repairs the pair before any ingestion. The checkpoint state
is written only after every object of the checkpoint, so the next run still sees the old SHAs and writes
both files again."""
from __future__ import annotations

import unittest

from tests.support.runs import export_all
from tests.support.sources import FakeAdapter
from tests.support.stores import Exact, Store, stored_state


class Killed(Exception):
    """Stands in for the Lambda being killed (Sandbox.Timedout)."""


class KillOnMetadata(Store):
    """Dies at the first metadata file write, after the body of the same document was written."""

    def put(self, key, body):
        if key.endswith(".metadata.json"):
            raise Killed(key)
        super().put(key, body)


class TestInterruptedExport(unittest.TestCase):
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
        entries_v1 = stored_state(torn, FakeAdapter(v1)).entries
        killing = KillOnMetadata()
        killing.objects, killing.checkpoints = torn.objects, torn.checkpoints
        with self.assertRaises(Killed):
            export_all(FakeAdapter(v2, metadata=metadata_v2), killing, Exact())
        self.assertNotEqual(torn.objects["x/a.md"], objects_v1["x/a.md"])  # the torn pair: new body...
        self.assertEqual(torn.objects["x/a.md.metadata.json"], objects_v1["x/a.md.metadata.json"])  # ...old metadata
        self.assertEqual(stored_state(torn, FakeAdapter(v1)).entries, entries_v1)  # the old checkpoint

        # The next export, before any ingestion, ends with exactly the clean objects.
        export_all(FakeAdapter(v2, metadata=metadata_v2), torn, Exact())
        self.assertEqual(torn.objects, clean.objects)


if __name__ == "__main__":
    unittest.main()
