"""D-265 finalisation: every final indexing outcome goes through ``finalise`` (plan section 2), the
commit stays atomic and idempotent, and a metric failure never invalidates a committed result (section 4).

Ownership records are written by the real writers: ``acquire_import`` then ``take_over``.
"""
import json
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from common.lock import DynamoSourceLock, InspectionFailed, LockLost
from finalise_index.handler import finalise
from tests.support.runs import CONTRACTS
from tests.support.tables import FakeControlTable

REQUEST = json.loads((CONTRACTS / "sync-protocol.contract.json").read_text("utf-8"))["indexRequest"]["example"]
START = datetime(2026, 11, 19, 3, 0, tzinfo=timezone.utc)
INDEX_RUN = {"Name": "gitlab-run-1", "Id": "arn:aws:states:eu-west-1:111111111111:execution:IndexSource:gitlab-run-1",
             "StartTime": "2026-11-19T03:10:00.000Z"}
CLEAN = {"IngestionJobId": "job-1", "Status": "COMPLETE", "Statistics": {"NumberOfDocumentsFailed": 0}}
METRIC = {"metric_namespace": "RagIngestion/Sync", "metric_name": "LastCompleteSyncUpdated"}


def no_inspection(_source):
    raise AssertionError("this outcome needs no Bedrock inspection")


class Metrics:
    def __init__(self, error=None):
        self.error, self.calls = error, []

    def put_metric_data(self, **kwargs):
        self.calls.append(kwargs)
        if self.error:
            raise self.error


class Finalise(unittest.TestCase):
    def setUp(self):
        self.table = FakeControlTable()
        self.lock = DynamoSourceLock(self.table, import_seconds=45000, index_seconds=86400, drain_seconds=960)
        self.import_run("run-1", START)
        self.lock.take_over("gitlab", "run-1", INDEX_RUN)

    def import_run(self, name, start):
        run = {"Name": name, "Id": f"arn:aws:states:eu-west-1:111111111111:execution:ImportSource:{name}",
               "StartTime": start.strftime("%Y-%m-%dT%H:%M:%S.000Z")}
        self.assertTrue(self.lock.acquire_import("gitlab", run, lambda _: "SUCCEEDED", lambda: False, now=start))

    def finalise(self, active=no_inspection, metrics=None, request=REQUEST, **outcome):
        self.metrics = metrics or Metrics()
        return finalise({"request": request, "execution": INDEX_RUN, **outcome}, self.lock, self.metrics, active, **METRIC)

    def assert_released(self):
        self.assertNotIn("lock#gitlab", self.table.items)
        self.assertNotIn("source#gitlab", self.table.items)
        self.assertEqual(self.metrics.calls, [])

    def assert_retained(self):
        self.assertEqual(self.table.items["lock#gitlab"]["lockOwner"], "index#gitlab-run-1")
        self.assertNotIn("source#gitlab", self.table.items)
        self.assertEqual(self.metrics.calls, [])


class TestOutcomeTable(Finalise):
    def test_a_definitive_start_rejection_with_no_source_job_releases(self):
        for error in ("BedrockAgent.ValidationException", "BedrockAgent.ConflictException"):
            with self.subTest(error=error):
                self.setUp()
                out = self.finalise(startError=error, active=lambda source: source != "gitlab")
                self.assertEqual(out, {"status": "released", "reason": "startRejected", "freshnessUpdated": False})
                self.assert_released()

    def test_a_start_rejection_after_capacity_retries_keeps_ownership_while_a_source_job_is_active(self):
        out = self.finalise(startError="BedrockAgent.ConflictException", active=lambda _source: True)
        self.assertEqual(out, {"status": "retained", "reason": "activeJob", "freshnessUpdated": False})
        self.assert_retained()

    def test_a_start_rejection_whose_inspection_fails_keeps_ownership(self):
        def unavailable(_source):
            raise InspectionFailed("ListIngestionJobs failed")
        out = self.finalise(startError="BedrockAgent.ConflictException", active=unavailable)
        self.assertEqual(out, {"status": "retained", "reason": "inspectionFailed", "freshnessUpdated": False})
        self.assert_retained()

    def test_a_failed_or_stopped_job_releases(self):
        for status in ("FAILED", "STOPPED"):
            with self.subTest(status=status):
                self.setUp()
                out = self.finalise(job={**CLEAN, "Status": status})
                self.assertEqual(out, {"status": "released", "reason": "jobFailed", "freshnessUpdated": False})
                self.assert_released()

    def test_a_complete_job_with_failed_documents_releases(self):
        for statistics in ({"NumberOfDocumentsFailed": 2}, {}):
            with self.subTest(statistics=statistics):
                self.setUp()
                out = self.finalise(job={**CLEAN, "Statistics": statistics})
                self.assertEqual(out, {"status": "released", "reason": "documentsFailed", "freshnessUpdated": False})
                self.assert_released()

    def test_a_clean_job_after_a_safe_incomplete_import_releases(self):
        out = self.finalise(request={**REQUEST, "importComplete": False}, job=CLEAN)
        self.assertEqual(out, {"status": "released", "reason": "importIncomplete", "freshnessUpdated": False})
        self.assert_released()

    def test_a_clean_job_after_a_complete_import_commits_and_releases_atomically(self):
        out = self.finalise(job=CLEAN)
        self.assertEqual(out, {"status": "indexed", "freshnessUpdated": True, "metricPublished": True})
        self.assertEqual(self.table.transactions, 1)
        self.assertNotIn("lock#gitlab", self.table.items)
        self.assertEqual(self.table.items["source#gitlab"]["jobId"], "job-1")
        self.assertEqual(self.metrics.calls, [{"Namespace": "RagIngestion/Sync", "MetricData": [{
            "MetricName": "LastCompleteSyncUpdated", "Dimensions": [{"Name": "Source", "Value": "gitlab"}],
            "Value": 1, "Unit": "Count"}]}])

    def test_an_uncertain_start_keeps_ownership_for_the_next_schedule(self):
        for error in ("States.Timeout", "BedrockAgent.InternalServerException", "States.TaskFailed"):
            with self.subTest(error=error):
                self.setUp()
                out = self.finalise(startError=error)
                self.assertEqual(out, {"status": "retained", "reason": "uncertainStart", "freshnessUpdated": False})
                self.assert_retained()

    def test_an_unreadable_job_status_keeps_ownership(self):
        out = self.finalise(statusError="BedrockAgent.AccessDeniedException")
        self.assertEqual(out, {"status": "retained", "reason": "unreadableStatus", "freshnessUpdated": False})
        self.assert_retained()

    def test_an_outcome_must_name_exactly_one_result(self):
        for outcome in ({}, {"job": CLEAN, "startError": "States.Timeout"}, {"job": {**CLEAN, "Status": "IN_PROGRESS"}}):
            with self.subTest(outcome=outcome), self.assertRaises(ValueError):
                self.finalise(**outcome)
        self.assert_retained()


class TestReleaseNeverTouchesAnotherOwner(Finalise):
    def test_a_release_after_another_import_recovered_leaves_that_import_alone(self):
        self.table.items.pop("lock#gitlab")
        self.import_run("run-2", START + timedelta(days=1))
        before = dict(self.table.items["lock#gitlab"])
        out = self.finalise(job={**CLEAN, "Status": "FAILED"})
        self.assertEqual(out["status"], "released")
        self.assertEqual(self.table.items["lock#gitlab"], before)


class TestCommit(Finalise):
    def test_metric_failure_does_not_invalidate_the_committed_indexing_result(self):
        out = self.finalise(job=CLEAN, metrics=Metrics(ConnectionError("metric unavailable")))
        self.assertEqual(out, {"status": "indexed", "freshnessUpdated": True, "metricPublished": False})
        self.assertEqual(self.table.items["source#gitlab"]["jobId"], "job-1")
        self.assertNotIn("lock#gitlab", self.table.items)

    def test_commit_and_lost_answer_retry(self):
        self.finalise(job=CLEAN)
        self.assertNotIn("lock#gitlab", self.table.items)
        self.assertEqual(self.table.items["source#gitlab"]["jobId"], "job-1")
        out = self.finalise(job=CLEAN)  # the retry finds its own job id and no record
        self.assertEqual(out, {"status": "indexed", "freshnessUpdated": True, "metricPublished": True})
        self.assertEqual(self.table.items["source#gitlab"]["jobId"], "job-1")

    def test_new_owner_blocks_a_delayed_retry(self):
        self.finalise(job=CLEAN)
        self.import_run("newer", START + timedelta(days=1))
        with self.assertRaises(LockLost):
            self.finalise(job=CLEAN)
        self.assertEqual(self.table.items["lock#gitlab"]["lockOwner"], "import#newer")

    def test_an_older_import_than_the_recorded_one_is_superseded_and_released(self):
        self.table.items["source#gitlab"] = {"pk": "source#gitlab", "snapshotCapturedAt": "2026-11-20T03:00:00Z",
                                             "jobId": "job-newer", "indexedAt": "x", "partial": False}
        out = self.finalise(job=CLEAN)
        self.assertEqual(out, {"status": "superseded", "freshnessUpdated": False})
        self.assertNotIn("lock#gitlab", self.table.items)
        self.assertEqual(self.table.items["source#gitlab"]["jobId"], "job-newer")


if __name__ == "__main__":
    unittest.main()
