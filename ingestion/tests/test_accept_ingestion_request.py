"""Acceptance is the ingestion request's validation and ownership boundary."""
import json
import unittest

from accept_ingestion_request.handler import accept
from common.ingestion_request import RequestRejected
from common.lock import DynamoSourceLock, LockLost
from tests.support.runs import CONTRACTS
from tests.support.tables import FakeControlTable, acquire

REQUEST = json.loads((CONTRACTS / "sync-protocol.contract.json").read_text("utf-8"))["ingestionRequest"]["example"]


class TestAccept(unittest.TestCase):
    def test_valid_request_transfers_only_its_export_lock(self):
        table = FakeControlTable()
        acquire(table, "gitlab", REQUEST["owner"])
        result = accept(REQUEST, "gitlab-run-1", {"gitlab": "DSGITLAB01"}, DynamoSourceLock(table, 90000))
        self.assertEqual(result, {"source": "gitlab", "dataSourceId": "DSGITLAB01"})
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], "ingest#gitlab-run-1")

    def test_stale_request_cannot_take_a_newer_lock(self):
        table = FakeControlTable()
        acquire(table, "gitlab", "export#newer")
        with self.assertRaises(LockLost):
            accept(REQUEST, "gitlab-run-1", {"gitlab": "DSGITLAB01"}, DynamoSourceLock(table, 90000))

    def test_invalid_request_cannot_take_a_lock(self):
        table = FakeControlTable()
        with self.assertRaises(RequestRejected):
            accept({**REQUEST, "version": 999}, "gitlab-run-1", {"gitlab": "DSGITLAB01"}, DynamoSourceLock(table, 90000))
        self.assertEqual(table.items, {})
