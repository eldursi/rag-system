"""Cleanup accepts only its configured source and a live source lock."""
import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch

from cleanup_removed_scopes.handler import handle
from common.lock import LockLost
from tests.support.tables import FakeControlTable


class FakeSession:
    def __init__(self, table):
        self.table = table

    def resource(self, name):
        assert name == "dynamodb"
        return SimpleNamespace(Table=lambda _: self.table)

    def client(self, name):
        assert name == "s3"
        return object()


class Context:
    aws_request_id = "invocation-1"

    def get_remaining_time_in_millis(self):
        return 120_000


ENV = {"SOURCE_NAME": "gitlab", "S3_BUCKET": "corpus", "CONTROL_TABLE_NAME": "control", "EXACT_TABLE_NAME": "exact"}
EVENT = {"source": "gitlab", "owner": "export#run-1"}
NOW = datetime(2026, 12, 2, tzinfo=timezone.utc)


class CleanupHandlerTest(unittest.TestCase):
    def test_checks_source_owner_timeout_and_passes_only_configured_scopes(self):
        table = FakeControlTable()
        table.items["lock#gitlab"] = {"pk": "lock#gitlab", "lockOwner": "export#run-1", "lockExpiresAt": "2026-12-03T00:00:00Z"}
        with patch("cleanup_removed_scopes.handler.cleanup_removed_scopes", return_value={"status": "done"}) as clean:
            self.assertEqual(handle(EVENT, Context(), ENV, FakeSession(table), ("group/approved",), {"jira-key"}, now=NOW), {"status": "done"})
        adapter, _, _, _, assert_owner, limit, should_stop, invocation, expires_at = clean.call_args.args
        self.assertEqual(adapter.scopes, ("group/approved",))
        self.assertEqual(adapter.scope_prefix("group/project"), "gitlab/group/project/")
        self.assertEqual(limit, 500)
        self.assertEqual(invocation, "invocation-1")
        self.assertFalse(should_stop())
        self.assertEqual(expires_at, "2026-12-02T00:03:00Z")
        assert_owner()
        table.items["lock#gitlab"]["lockOwner"] = "export#other"
        with self.assertRaises(LockLost):
            assert_owner()

    def test_a_draining_lock_refuses_cleanup(self):
        table = FakeControlTable()
        table.items["lock#gitlab"] = {"pk": "lock#gitlab", "lockOwner": "export#run-1",
                                      "lockExpiresAt": "2026-12-03T00:00:00Z", "draining": True}
        with patch("cleanup_removed_scopes.handler.cleanup_removed_scopes") as clean, self.assertRaises(LockLost):
            handle(EVENT, Context(), ENV, FakeSession(table), ("g/p",), {"jira-key"}, now=NOW)
        clean.assert_not_called()

    def test_wrong_source_and_expired_lock_refuse_cleanup(self):
        table = FakeControlTable()
        table.items["lock#gitlab"] = {"pk": "lock#gitlab", "lockOwner": "export#run-1", "lockExpiresAt": "2026-12-01T00:00:00Z"}
        with self.assertRaises(ValueError):
            handle({**EVENT, "source": "confluence"}, Context(), ENV, FakeSession(table), ("g/p",), {"jira-key"}, now=NOW)
        with self.assertRaises(LockLost):
            handle(EVENT, Context(), ENV, FakeSession(table), ("g/p",), {"jira-key"}, now=NOW)
        for value in (None, "not-a-timestamp", 123):
            table.items["lock#gitlab"]["lockExpiresAt"] = value
            with self.subTest(expiry=value), self.assertRaises(LockLost):
                handle(EVENT, Context(), ENV, FakeSession(table), ("g/p",), {"jira-key"}, now=NOW)

    def test_timeout_margin_refuses_more_work(self):
        context = Context()
        context.get_remaining_time_in_millis = lambda: 60_000
        table = FakeControlTable()
        table.items["lock#gitlab"] = {"pk": "lock#gitlab", "lockOwner": "export#run-1", "lockExpiresAt": "2026-12-03T00:00:00Z"}
        with patch("cleanup_removed_scopes.handler.cleanup_removed_scopes", return_value={"status": "more"}) as clean:
            handle(EVENT, context, ENV, FakeSession(table), ("g/p",), {"jira-key"}, now=NOW)
        self.assertTrue(clean.call_args.args[6]())
