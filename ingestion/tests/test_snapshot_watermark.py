"""Exporter watermark timestamp contract: source capture, not KB completion, anchors freshness.
Both exporters take it from ``common.handler.run_export``, which calls the engine's helper."""
from datetime import datetime, timedelta, timezone
import unittest

from common.engine import snapshot_captured_at


class TestSnapshotWatermark(unittest.TestCase):
    def test_exporters_emit_a_normalized_utc_capture_timestamp(self):
        captured = datetime(2026, 9, 23, 12, 0, 0, tzinfo=timezone.utc)
        self.assertEqual(snapshot_captured_at(captured), "2026-09-23T12:00:00Z")
        # A non-UTC clock is normalized to the same Z form.
        self.assertEqual(snapshot_captured_at(captured.astimezone(timezone(timedelta(hours=2)))), "2026-09-23T12:00:00Z")


if __name__ == "__main__":
    unittest.main()
