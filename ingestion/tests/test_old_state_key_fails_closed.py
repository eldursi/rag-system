"""A sync state with the old key name ``sidecar_sha`` (before D-183) fails closed (D-127).

The stored key is ``metadata_sha`` now. A state written before the rename is refused, not read
half-way: the operator deletes it once and the next run rebuilds it (docs/RUNBOOK.md).
"""
from __future__ import annotations

import unittest

from common import engine
from common.engine import StateCorruptError
from confluence_export.adapter import ConfluenceAdapter
from gitlab_export import manifest
from tests.test_manifest import doc, state_after


class OldStateKeyFailsClosed(unittest.TestCase):
    def test_the_gitlab_sync_state_stores_metadata_sha(self):
        text = manifest.serialize_manifest(manifest.from_state(state_after([doc("a.md")])))
        self.assertIn('"metadata_sha"', text)

    def test_a_gitlab_state_with_the_old_key_fails_closed(self):
        text = manifest.serialize_manifest(manifest.from_state(state_after([doc("a.md")])))
        with self.assertRaises(StateCorruptError):
            manifest.deserialize_manifest(text.replace('"metadata_sha"', '"sidecar_sha"'))

    def test_a_confluence_state_with_the_old_key_fails_closed(self):
        key = "confluence/ENG/1.html"
        state = engine.SyncState(entries={key: engine.StateEntry(
            key=key, body_sha="b", metadata_sha="m", version="1", label="Runbook")})
        raw = ConfluenceAdapter(None).encode_state(state)
        self.assertIn(b'"metadata_sha"', raw)
        with self.assertRaises(StateCorruptError):
            ConfluenceAdapter(None).decode_state(raw.replace(b'"metadata_sha"', b'"sidecar_sha"'))


if __name__ == "__main__":
    unittest.main()
