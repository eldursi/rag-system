"""The Python half of the seed-sidecar byte contract.

`tests/seed-sidecar-bytes.test.ts` asserts the JavaScript seed generator against the same GOLDEN
string. The generator claimed to be byte-identical to `serialize_sidecar` and was not: json.dumps
with sort_keys=True sorts at every level, while the generator sorted only the outer attribute
names. Either side drifting from GOLDEN now turns its own suite red.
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
