"""D-96: a first sync larger than 1 Lambda run resumes instead of starting from zero.

The engine saves the sync state after each scope (GitLab project, Confluence space) completes,
so a run that stops leaves the completed scopes' cursors behind and the next run skips them
(2 calls each, D-77). Given the Lambda's remaining time, the engine starts no new scope when less
than the reserve remains: it reports the run incomplete with the scopes not reached and writes one
``RAG_INGEST_BUDGET_STOP`` line (alarmed through a metric filter). The workflow's existing
incomplete path applies: no watermark, lease released.
"""
from __future__ import annotations

import json
import unittest
import urllib.parse
from unittest import mock

from common import engine
from common.retry import RetryPolicy
from gitlab_export import content, manifest
from gitlab_export.adapter import GitLabAdapter
from gitlab_export.gitlab_client import GitLabHttpSource
from tests.test_engine import Exact, Kb, Store
from tests.test_project_isolation import FakeGitLabApi

FIRST, SECOND = "team/first", "team/second"
FIRST_KEY = content.s3_key_for(FIRST, "a.md")
SECOND_KEY = content.s3_key_for(SECOND, "b.md")
FIRST_PREFIX, SECOND_PREFIX = content.s3_key_for(FIRST, ""), content.s3_key_for(SECOND, "")
PLENTY_MS = 600_000


class RecordingApi(FakeGitLabApi):
    """Records each file read by project; a file read in ``raising`` raises (a crash mid-run)."""

    def __init__(self, projects, raising=()):
        super().__init__(projects)
        self.raising = set(raising)
        self.file_reads: list[str] = []

    def urlopen(self, req, timeout=None):
        if "/repository/files/" in req.full_url:
            project = next(p for p in self.projects if f"/projects/{urllib.parse.quote(p, safe='')}" in req.full_url)
            self.file_reads.append(project)
            if project in self.raising:
                raise RuntimeError("the Lambda died here")
        return super().urlopen(req, timeout)


def corpus():
    return {FIRST: {"a.md": b"# a v1"}, SECOND: {"b.md": b"# b v1"}}


def run(api, store, remaining_ms=None):
    source = GitLabHttpSource(
        "https://gitlab.example.com", "tok", tuple(api.projects), (),
        retry=RetryPolicy(sleep=lambda s: None, jitter=lambda: 0.0),
    )
    with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", api.urlopen):
        return engine.run_sync(GitLabAdapter(source), store, Exact(), Kb(), remaining_ms=remaining_ms)


def stored_state(store):
    return GitLabAdapter(None).decode_state(store.objects[manifest.MANIFEST_KEY])


class TestStateSavedPerScope(unittest.TestCase):
    def test_a_crash_in_scope_2_keeps_scope_1_and_the_next_run_skips_it(self):
        store = Store()
        with self.assertRaises(RuntimeError):
            run(RecordingApi(corpus(), raising={SECOND}), store)
        state = stored_state(store)
        self.assertIn(FIRST_KEY, state.entries)
        self.assertIn(FIRST_PREFIX, state.cursors)  # scope 1 is done: its cursor is saved
        self.assertNotIn(SECOND_PREFIX, state.cursors)

        api = RecordingApi(corpus())
        result = run(api, store)
        self.assertTrue(result.export_complete)
        self.assertEqual(api.file_reads, [SECOND])  # scope 1 costs no file read
        self.assertEqual(store.objects[SECOND_KEY], b"# b v1\n")


class TestTimeBudget(unittest.TestCase):
    def test_a_budget_stop_leaves_scope_2_for_the_next_run_which_completes(self):
        store = Store()
        api = RecordingApi(corpus())
        # Ample time before scope 1; under the 90 s reserve once scope 1 has been read.
        with self.assertLogs("common.engine", "WARNING") as logs:
            result = run(api, store, remaining_ms=lambda: 10_000 if api.file_reads else PLENTY_MS)
        self.assertEqual(api.file_reads, [FIRST])
        self.assertIn(FIRST_KEY, store.objects)
        self.assertNotIn(SECOND_KEY, store.objects)
        self.assertFalse(result.export_complete)
        self.assertEqual(result.scopes_not_reached, (SECOND_PREFIX,))
        line = next(m for m in logs.output if engine.BUDGET_STOP_LOG_EVENT in m)
        self.assertEqual(json.loads(line.split(engine.BUDGET_STOP_LOG_EVENT, 1)[1])["scopesLeft"], [SECOND_PREFIX])
        self.assertNotIn(SECOND_PREFIX, stored_state(store).cursors)

        summary = engine.export_summary(result, "2026-11-18T03:00:00Z")
        self.assertIs(summary["exportComplete"], False)
        self.assertEqual(summary["incompleteReason"], "time budget")
        self.assertEqual(summary["scopesNotReached"], [SECOND_PREFIX])

        api = RecordingApi(corpus())
        result = run(api, store, remaining_ms=lambda: PLENTY_MS)
        self.assertTrue(result.export_complete)
        self.assertEqual(api.file_reads, [SECOND])
        self.assertEqual(store.objects[SECOND_KEY], b"# b v1\n")
        summary = engine.export_summary(result, "2026-11-18T15:00:00Z")
        self.assertEqual((summary["incompleteReason"], summary["scopesNotReached"]), ("", []))

    def test_the_default_reserve_is_90_seconds(self):
        store = Store()
        api = RecordingApi(corpus())
        result = run(api, store, remaining_ms=lambda: 89_999)
        self.assertEqual(api.file_reads, [])
        self.assertEqual(result.scopes_not_reached, (FIRST_PREFIX, SECOND_PREFIX))
        api = RecordingApi(corpus())
        self.assertTrue(run(api, Store(), remaining_ms=lambda: 90_000).export_complete)

    def test_an_unread_document_reports_its_own_reason(self):
        result = engine.SyncResult(export_complete=False, incomplete=1)
        self.assertEqual(engine.export_summary(result, "t")["incompleteReason"], "unread documents")


class TestHandlerPassesRemainingTime(unittest.TestCase):
    def test_the_lambda_context_drives_the_budget(self):
        import sys
        import types

        from common.handler import Wiring, run_export
        from tests.test_engine import FakeAdapter
        from tests.test_source_lease import FakeTable

        table = FakeTable(None)
        session = types.SimpleNamespace(resource=lambda _name: types.SimpleNamespace(Table=lambda _t: table))
        boto3 = types.SimpleNamespace(session=types.SimpleNamespace(Session=lambda **_kw: session))
        store = Store()
        build = lambda _session: Wiring(FakeAdapter({"x/a.md": "A"}), store, Exact(), Kb())  # noqa: E731
        env = {"CONTROL_TABLE_NAME": "control", "SOURCE_LEASE_SECONDS": "14400", "SOURCE_NAME": "fake"}
        ctx = types.SimpleNamespace(aws_request_id="req-1", get_remaining_time_in_millis=lambda: 5_000)
        with mock.patch.dict(sys.modules, {"boto3": boto3}), mock.patch.dict("os.environ", env, clear=True):
            with self.assertLogs("common.engine", "WARNING"):
                summary = run_export({"owner": "exec-1"}, ctx, build)
        self.assertIs(summary["exportComplete"], False)
        self.assertEqual(summary["incompleteReason"], "time budget")
        self.assertNotIn("x/a.md", store.objects)


if __name__ == "__main__":
    unittest.main()
