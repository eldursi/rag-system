"""Exporter watermark timestamp contract: source capture, not KB completion, anchors freshness."""
from datetime import datetime, timezone
import unittest

from confluence_export.handler import snapshot_captured_at as confluence_snapshot_captured_at
from gitlab_export.handler import snapshot_captured_at as gitlab_snapshot_captured_at


class TestSnapshotWatermark(unittest.TestCase):
    def test_exporters_emit_a_normalized_utc_capture_timestamp(self):
        captured = datetime(2026, 9, 23, 12, 0, 0, tzinfo=timezone.utc)
        self.assertEqual(gitlab_snapshot_captured_at(captured), "2026-09-23T12:00:00Z")
        self.assertEqual(confluence_snapshot_captured_at(captured), "2026-09-23T12:00:00Z")


if __name__ == "__main__":
    unittest.main()
