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


class UtcIsoOrderTest(unittest.TestCase):
    """The lease conditions and the watermark compare these strings, so string order must be time order."""

    def test_a_whole_second_sorts_before_a_later_fraction(self):
        from datetime import datetime, timezone
        from common.engine import utc_iso
        whole = utc_iso(datetime(2026, 11, 19, 8, 0, 4, 0, tzinfo=timezone.utc))
        later = utc_iso(datetime(2026, 11, 19, 8, 0, 4, 123000, tzinfo=timezone.utc))
        next_second = utc_iso(datetime(2026, 11, 19, 8, 0, 5, 0, tzinfo=timezone.utc))
        self.assertLessEqual(whole, later)
        self.assertLess(later, next_second)
        self.assertEqual(later, "2026-11-19T08:00:04Z")
