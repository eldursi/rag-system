"""The shared helpers in ``common/``: the I1 SHA gate (``engine.content_sha``), the metadata file
byte form (``common.metadata``) and the UTC timestamp form (``engine.utc_iso``)."""
from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

from common.engine import content_sha, utc_iso
from common.metadata import parse_epoch, serialize_metadata, typed_attributes

GOLDEN = (
    '{"metadataAttributes":{"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}},'
    '"modified_at":{"value":{"numberValue":123,"type":"NUMBER"}},'
    '"title":{"value":{"stringValue":"Doc","type":"STRING"}}}}'
)


class TestContentSha(unittest.TestCase):
    def test_differs_for_different_input(self):
        self.assertNotEqual(content_sha("hello"), content_sha("hello!"))

    def test_matches_known_sha256_hex(self):
        # sha256("hello") - a fixed, independently-verifiable vector.
        self.assertEqual(content_sha("hello"), "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824")


class TestMetadataBytes(unittest.TestCase):
    """The metadata SHA gates re-embedding, so identical metadata must serialize to identical bytes:
    keys sorted at every level, no spaces, insertion order ignored."""

    def test_matches_the_golden_bytes_in_any_insertion_order(self):
        self.assertEqual(serialize_metadata({"title": "Doc", "deprecated": False, "modified_at": 123}), GOLDEN)
        self.assertEqual(serialize_metadata({"modified_at": 123, "title": "Doc", "deprecated": False}), GOLDEN)

    def test_typed_attributes_maps_each_value_type_and_drops_none(self):
        typed = typed_attributes({"s": "x", "flag": True, "n": 123, "list": ["a", "b"], "missing": None})
        self.assertEqual(typed, {
            "s": {"value": {"type": "STRING", "stringValue": "x"}},
            "flag": {"value": {"type": "BOOLEAN", "booleanValue": True}},  # not NUMBER: bool is an int
            "n": {"value": {"type": "NUMBER", "numberValue": 123}},
            "list": {"value": {"type": "STRING_LIST", "stringListValue": ["a", "b"]}},
        })

    def test_parse_epoch_iso_bare_date_and_garbage(self):
        self.assertEqual(parse_epoch("2024-06-01T00:00:00Z"), 1717200000)
        self.assertEqual(parse_epoch("2024-06-01"), 1717200000)  # bare date = midnight UTC
        self.assertIsNone(parse_epoch("not-a-date"))


class TestUtcIso(unittest.TestCase):
    """The lock conditions and the last complete sync compare these strings, so string order must be time order."""

    def test_any_zone_becomes_whole_seconds_utc_with_a_z(self):
        moment = datetime(2026, 9, 23, 12, 0, 0, tzinfo=timezone.utc)
        self.assertEqual(utc_iso(moment.astimezone(timezone(timedelta(hours=2)))), "2026-09-23T12:00:00Z")

    def test_a_whole_second_sorts_before_a_later_fraction(self):
        whole = utc_iso(datetime(2026, 11, 19, 8, 0, 4, 0, tzinfo=timezone.utc))
        later = utc_iso(datetime(2026, 11, 19, 8, 0, 4, 123000, tzinfo=timezone.utc))
        next_second = utc_iso(datetime(2026, 11, 19, 8, 0, 5, 0, tzinfo=timezone.utc))
        self.assertLessEqual(whole, later)
        self.assertLess(later, next_second)
        self.assertEqual(later, "2026-11-19T08:00:04Z")
