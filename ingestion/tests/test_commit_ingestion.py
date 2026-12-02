"""The commit records one complete ingestion and atomically releases its lock."""
import json
import unittest

from commit_ingestion.handler import commit
from common.lock import DynamoSourceLock, LockLost
from tests.support.runs import CONTRACTS
from tests.support.tables import FakeControlTable, acquire

REQUEST = json.loads((CONTRACTS / "sync-protocol.contract.json").read_text("utf-8"))["ingestionRequest"]["example"]


class TestCommit(unittest.TestCase):
    def test_commit_and_lost_answer_retry(self):
        table = FakeControlTable()
        acquire(table, "gitlab", "ingest#gitlab-run-1")
        lock = DynamoSourceLock(table, 90000)
        commit(REQUEST, "gitlab-run-1", "job-1", lock)
        self.assertNotIn("lock#gitlab", table.items)
        self.assertEqual(table.items["source#gitlab"]["jobId"], "job-1")
        commit(REQUEST, "gitlab-run-1", "job-1", lock)
        self.assertEqual(table.items["source#gitlab"]["jobId"], "job-1")

    def test_new_owner_blocks_a_delayed_retry(self):
        table = FakeControlTable()
        acquire(table, "gitlab", "ingest#gitlab-run-1")
        lock = DynamoSourceLock(table, 90000)
        commit(REQUEST, "gitlab-run-1", "job-1", lock)
        acquire(table, "gitlab", "export#newer")
        with self.assertRaises(LockLost):
            commit(REQUEST, "gitlab-run-1", "job-1", lock)
