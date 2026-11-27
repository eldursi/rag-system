"""Pins the shared I1 SHA gate (``engine.content_sha``) and the metadata file byte contract (D-44),
each defined once in ``common/`` for every source (D-50)."""
from __future__ import annotations

import json
import unittest

from common.engine import content_sha
from common.metadata import serialize_metadata


class TestContentSha(unittest.TestCase):
    def test_stable_for_same_input(self):
        self.assertEqual(content_sha("hello"), content_sha("hello"))

    def test_differs_for_different_input(self):
        self.assertNotEqual(content_sha("hello"), content_sha("hello!"))

    def test_matches_known_sha256_hex(self):
        # sha256("hello") - a fixed, independently-verifiable vector.
        self.assertEqual(
            content_sha("hello"),
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
        )


class TestSerializeMetadata(unittest.TestCase):
    def test_stable_for_same_input(self):
        attrs = {"source": "gitlab", "deprecated": False, "n": 1}
        self.assertEqual(serialize_metadata(attrs), serialize_metadata(attrs))

    def test_sorted_keys_and_compact_separators(self):
        out = serialize_metadata({"b": "2", "a": "1"})
        parsed = json.loads(out)
        self.assertEqual(list(parsed["metadataAttributes"].keys()), ["a", "b"])
        self.assertNotIn(" ", out)  # compact separators - no spaces after ',' or ':'

    def test_equals_the_old_inline_form_for_a_sample_dict(self):
        # The pre-consolidation inline form every metadata file builder used to write by hand.
        attrs = {"source": "gitlab", "deprecated": True, "modified_at": 1717200000}

        def typed(a: dict) -> dict:
            out = {}
            for k, v in a.items():
                if v is None:
                    continue
                if isinstance(v, bool):
                    out[k] = {"value": {"type": "BOOLEAN", "booleanValue": v}}
                elif isinstance(v, (int, float)):
                    out[k] = {"value": {"type": "NUMBER", "numberValue": v}}
                else:
                    out[k] = {"value": {"type": "STRING", "stringValue": str(v)}}
            return out

        old_form = json.dumps({"metadataAttributes": typed(attrs)}, sort_keys=True, separators=(",", ":"))
        self.assertEqual(serialize_metadata(attrs), old_form)

    def test_none_valued_attribute_is_dropped(self):
        out = json.loads(serialize_metadata({"present": "x", "missing": None}))
        self.assertIn("present", out["metadataAttributes"])
        self.assertNotIn("missing", out["metadataAttributes"])


if __name__ == "__main__":
    unittest.main()
