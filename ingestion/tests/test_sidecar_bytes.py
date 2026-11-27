"""The sidecar bytes: keys sorted at every level, no spaces, insertion order ignored (I1).

The sidecar SHA gates re-embedding, so identical metadata must serialize to identical bytes.
"""
import unittest

from common.metadata import serialize_sidecar

GOLDEN = (
    '{"metadataAttributes":{"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}},'
    '"modified_at":{"value":{"numberValue":123,"type":"NUMBER"}},'
    '"title":{"value":{"stringValue":"Doc","type":"STRING"}}}}'
)


class SidecarBytes(unittest.TestCase):
    def test_matches_the_shared_golden_bytes(self):
        self.assertEqual(
            serialize_sidecar({"title": "Doc", "deprecated": False, "modified_at": 123}),
            GOLDEN,
        )

    def test_insertion_order_does_not_change_the_bytes(self):
        # I1: the sidecar SHA gates re-embedding, so identical metadata must serialize identically.
        self.assertEqual(
            serialize_sidecar({"modified_at": 123, "title": "Doc", "deprecated": False}),
            GOLDEN,
        )


if __name__ == "__main__":
    unittest.main()
