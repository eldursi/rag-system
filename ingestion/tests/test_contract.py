"""``contracts/sync-protocol.contract.json``: the ingestion request carries the completion export.

The ``completion`` block belongs to ExportSource's native state; the TypeScript tests check it.
"""
from __future__ import annotations

import json
import unittest

from tests.support.runs import CONTRACTS

PROTOCOL = json.loads((CONTRACTS / "sync-protocol.contract.json").read_text("utf-8"))


class TestContract(unittest.TestCase):
    def test_the_ingestion_request_carries_the_completion_export(self):
        request = PROTOCOL["ingestionRequest"]
        self.assertEqual(sorted(request["example"]), sorted(request["keys"]))
        self.assertEqual(request["example"]["export"], PROTOCOL["completion"]["example"]["out"]["export"])

    def test_no_batch_plan_remains(self):
        self.assertFalse({"plan", "actions", "batchResultMaxBytes"} & set(PROTOCOL))


if __name__ == "__main__":
    unittest.main()
