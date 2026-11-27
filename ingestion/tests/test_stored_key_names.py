"""The stored sync-state key ``sidecar_sha`` keeps its old name (D-183).

The code calls the field ``metadata_sha``, but existing sync states in S3 hold ``"sidecar_sha"``.
A rename of the stored key would fail every existing sync state closed (D-127), so these tests
pin the name on both exporters.
"""
from __future__ import annotations

import unittest

from common import engine
from confluence_export.adapter import ConfluenceAdapter
from tests.test_manifest import doc, state_after
from gitlab_export import manifest


class StoredKeyNames(unittest.TestCase):
    def test_the_gitlab_sync_state_stores_sidecar_sha(self):
        text = manifest.serialize_manifest(manifest.from_state(state_after([doc("a.md")])))
        self.assertIn('"sidecar_sha"', text)
        self.assertNotIn('"metadata_sha"', text)
        restored = manifest.deserialize_manifest(text)
        self.assertEqual(manifest.serialize_manifest(restored), text)

    def test_the_confluence_sync_state_stores_sidecar_sha(self):
        key = "confluence/ENG/1.html"
        state = engine.SyncState(entries={key: engine.StateEntry(
            key=key, body_sha="b", metadata_sha="m", version="1", label="Runbook")})
        raw = ConfluenceAdapter(None).encode_state(state)
        self.assertIn(b'"sidecar_sha"', raw)
        self.assertNotIn(b'"metadata_sha"', raw)
        restored = ConfluenceAdapter(None).decode_state(raw)
        self.assertEqual(restored.entries[key].metadata_sha, "m")


if __name__ == "__main__":
    unittest.main()
