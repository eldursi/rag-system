"""``contracts/sync-protocol.contract.json``: the Python side agrees with the shared protocol (D-265).

ImportSource builds the indexing request natively; the TypeScript tests check that side.
"""
from __future__ import annotations

import json
import unittest

from common import index_request, lock
from tests.support.runs import CONTRACTS

PROTOCOL = json.loads((CONTRACTS / "sync-protocol.contract.json").read_text("utf-8"))


class TestContract(unittest.TestCase):
    def test_the_indexing_request_has_exactly_the_contract_keys(self):
        request = PROTOCOL["indexRequest"]
        self.assertEqual(sorted(request["example"]), sorted(request["keys"]))
        self.assertEqual(sorted(index_request.KEYS), sorted(request["keys"]))
        self.assertEqual(index_request.parse(request["example"]), request["example"])

    def test_the_owner_prefixes_are_the_contract_ones(self):
        owners = PROTOCOL["owners"]
        self.assertEqual((lock.IMPORT_PREFIX, lock.INDEX_PREFIX), (owners["importPrefix"], owners["indexPrefix"]))
        self.assertLessEqual(len(lock.IMPORT_PREFIX) + index_request.NAME_LIMIT, owners["maxLength"])

    def test_no_batch_plan_remains(self):
        self.assertFalse({"plan", "actions", "batchResultMaxBytes", "completion"} & set(PROTOCOL))


if __name__ == "__main__":
    unittest.main()
