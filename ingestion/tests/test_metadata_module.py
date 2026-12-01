"""``common.metadata`` owns the Metadata file: its budget, its bytes, its ``deprecated`` mark and the
trimming of a list attribute until the file fits (D-25, D-163)."""
from __future__ import annotations

import json
import unittest
from unittest import mock

from common import metadata
from common.metadata import (
    METADATA_MALFORMED, METADATA_MAX_BYTES, METADATA_MAX_KEYS, METADATA_OVER_CAP,
    check_budget, fit, mark_deprecated, serialize_metadata, typed_attributes,
)


def keys(text: str) -> int:
    return len(json.loads(text)["metadataAttributes"])


class Budget(unittest.TestCase):
    def test_the_budget_keeps_a_margin_under_the_kb_cap(self):
        self.assertEqual((METADATA_MAX_BYTES, METADATA_MAX_KEYS), (921, 30))
        self.assertLess(METADATA_MAX_BYTES, metadata.KB_METADATA_CAP_BYTES)
        self.assertLess(METADATA_MAX_KEYS, metadata.KB_METADATA_CAP_KEYS)

    def test_a_file_inside_both_limits_passes(self):
        self.assertIsNone(check_budget(serialize_metadata({"title": "T"})))

    def test_too_many_bytes_is_over_the_cap(self):
        self.assertEqual(check_budget(serialize_metadata({"title": "t" * METADATA_MAX_BYTES})), METADATA_OVER_CAP)

    def test_too_many_keys_is_over_the_cap(self):
        text = serialize_metadata({f"k{i}": True for i in range(METADATA_MAX_KEYS + 1)})
        self.assertEqual(check_budget(text), METADATA_OVER_CAP)

    def test_malformed_json_has_its_own_reason(self):
        self.assertEqual(METADATA_MALFORMED, "metadata-malformed")
        self.assertEqual(check_budget('{"metadataAttributes": '), METADATA_MALFORMED)

    def test_a_file_of_the_wrong_shape_is_malformed(self):
        for text in ('{"metadataAttributes": null}', '{"metadataAttributes": "x"}', '{"metadataAttributes": [1, 2]}',
                     '[]', '"x"', '{"metadataAttributes": {"title": "T"}}',
                     '{"metadataAttributes": {"title": {"type": "STRING"}}}'):
            with self.subTest(text=text):
                self.assertEqual(check_budget(text), METADATA_MALFORMED)


class Fit(unittest.TestCase):
    def test_a_key_count_overflow_trims_the_list(self):
        # 30 typed keys are over 921 bytes on their own, so the byte limit is raised here to test
        # the key limit alone. 30 plain keys + the list = 31 keys: the list goes.
        attributes = {f"k{i:02d}": True for i in range(METADATA_MAX_KEYS)}
        with mock.patch.object(metadata, "METADATA_MAX_BYTES", 100_000):
            text = fit({**attributes, "identifiers": ["a#1", "b#2"]}, "identifiers")
            self.assertIsNone(check_budget(text))
        self.assertNotIn("identifiers", json.loads(text)["metadataAttributes"])
        self.assertEqual(keys(text), METADATA_MAX_KEYS)

    def test_a_byte_overflow_drops_items_from_the_end(self):
        items = [f"service-repo#{'x' * 80}-{n}" for n in range(10)]
        text = fit({"title": "T", "identifiers": items}, "identifiers")
        kept = json.loads(text)["metadataAttributes"]["identifiers"]["value"]["stringListValue"]
        self.assertTrue(0 < len(kept) < 10)
        self.assertEqual(kept, items[: len(kept)])
        self.assertLessEqual(len(text.encode("utf-8")), METADATA_MAX_BYTES)
        # The largest prefix that fits: 1 more item would be over the budget.
        more = serialize_metadata({"title": "T", "identifiers": items[: len(kept) + 1]})
        self.assertGreater(len(more.encode("utf-8")), METADATA_MAX_BYTES)

    def test_an_empty_list_is_absent(self):
        self.assertEqual(fit({"title": "T", "identifiers": []}, "identifiers"), serialize_metadata({"title": "T"}))

    def test_a_file_that_fits_is_the_serializer_output(self):
        attributes = {"title": "T", "identifiers": ["a#1"]}
        self.assertEqual(fit(attributes, "identifiers"), serialize_metadata(attributes))


def previous_engine_mark(text: str) -> str:
    """The JSON handling ``engine._Run._mark_deprecated`` did before ``mark_deprecated`` existed."""
    data = json.loads(text)
    data.setdefault("metadataAttributes", {})["deprecated"] = typed_attributes({"deprecated": True})["deprecated"]
    return json.dumps(data, sort_keys=True, separators=(",", ":"))


class MarkDeprecated(unittest.TestCase):
    SAMPLES = (
        serialize_metadata({"source": "gitlab", "title": "Ünïcode – T", "deprecated": False, "modified_at": 1,
                            "identifiers": ["route#/x"]}),
        serialize_metadata({"source": "confluence", "title": "T", "deprecated": True}),
        '{"t":"x/a.md"}',
        '{ "metadataAttributes" : {"title": {"value": {"type": "STRING", "stringValue": "T"}}} }',
    )

    def test_the_output_equals_the_previous_engine_output(self):
        for text in self.SAMPLES:
            with self.subTest(text=text):
                self.assertEqual(mark_deprecated(text), previous_engine_mark(text))

    def test_the_output_is_in_the_serializer_format(self):
        text = serialize_metadata({"title": "T", "deprecated": False})
        self.assertEqual(mark_deprecated(text), serialize_metadata({"title": "T", "deprecated": True}))
        self.assertEqual(mark_deprecated(mark_deprecated(text)), mark_deprecated(text))


if __name__ == "__main__":
    unittest.main()
