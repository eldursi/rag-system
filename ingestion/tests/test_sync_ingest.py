"""IngestSource's application steps (ingestion/sync_ingest, ADR-0022). Fakes stand in for Bedrock,
CloudWatch and the control table; the control table evaluates the real condition expressions."""
from __future__ import annotations

import copy
import hashlib
import json
import unittest

from common.ingestion_request import RequestRejected
from common.lock import DynamoSourceLock, LockLost
from sync_ingest.handler import Config, HeartbeatFailed, IngestionJobFailed, StartRefused, handle
from tests.support.runs import CONTRACTS
from tests.support.tables import FakeControlTable

REQUEST = json.loads((CONTRACTS / "sync-protocol.contract.json").read_text("utf-8"))["ingestionRequest"]["example"]
RUN = "gitlab-run-1"
DS = {"gitlab": "DSGITLAB01", "confluence": "DSCONFL001"}


class AwsError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.response = {"Error": {"Code": code}}


class FakeBedrock:
    def __init__(self):
        self.jobs = {ds: [] for ds in DS.values()}  # newest first
        self.started: list[dict] = []
        self.start_error: str | None = None
        self.lose_start_answer = False

    def list_ingestion_jobs(self, knowledgeBaseId, dataSourceId, sortBy, maxResults):  # noqa: N803
        return {"ingestionJobSummaries": copy.deepcopy(self.jobs[dataSourceId][:maxResults])}

    def start_ingestion_job(self, knowledgeBaseId, dataSourceId, clientToken, description):  # noqa: N803
        self.started.append({"dataSourceId": dataSourceId, "clientToken": clientToken, "description": description})
        if self.start_error:
            raise AwsError(self.start_error)
        job = {"ingestionJobId": f"job-{len(self.started)}", "status": "STARTING", "description": description,
               "statistics": {"numberOfDocumentsFailed": 0}}
        self.jobs[dataSourceId].insert(0, job)
        if self.lose_start_answer:
            raise AwsError("InternalServerException")  # the job exists, the answer is lost
        return {"ingestionJob": job}

    def get_ingestion_job(self, knowledgeBaseId, dataSourceId, ingestionJobId):  # noqa: N803
        return {"ingestionJob": next(j for j in self.jobs[dataSourceId] if j["ingestionJobId"] == ingestionJobId)}


class FakeCloudWatch:
    def __init__(self, fail=False):
        self.calls, self.fail = [], fail

    def put_metric_data(self, **kwargs):
        if self.fail:
            raise AwsError("InternalServiceError")
        self.calls.append(kwargs)


def setup(holder="export#run-1"):
    table = FakeControlTable()
    lock = DynamoSourceLock(table, lock_seconds=14400)
    if holder:
        lock.acquire("gitlab", holder)
    bedrock, cloudwatch = FakeBedrock(), FakeCloudWatch()
    cfg = Config("KB12345678", DS, lock, bedrock, cloudwatch, "RagIngestion/Sync", "LastCompleteSyncUpdated")
    return cfg, table, bedrock


def step(cfg, action, **extra):
    return handle(cfg, {"action": action, "run": RUN, **extra})


def end_job(bedrock, status="COMPLETE", failed=0):
    """The ended job as IngestSource's GetJob passes it to finaliseIngestion (Step Functions field names)."""
    job = bedrock.jobs[DS["gitlab"]][0]
    return {"IngestionJobId": job["ingestionJobId"], "Status": status, "Statistics": {"NumberOfDocumentsFailed": failed}}


class TestBegin(unittest.TestCase):
    def test_takes_the_lock_over_from_the_export(self):
        cfg, table, _ = setup()
        self.assertEqual(step(cfg, "prepareIngestion", request=REQUEST), {"source": "gitlab", "dataSourceId": DS["gitlab"]})
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], f"ingest#{RUN}")
        self.assertEqual(step(cfg, "prepareIngestion", request=REQUEST), {"source": "gitlab", "dataSourceId": DS["gitlab"]})  # a retry after a lost answer

    def test_a_2nd_run_for_the_same_export_is_refused(self):
        cfg, _, _ = setup(holder="ingest#gitlab-other-run")
        with self.assertRaises(LockLost):
            step(cfg, "prepareIngestion", request=REQUEST)

    def test_an_invalid_request_or_an_unknown_source_is_rejected_without_a_lock_call(self):
        cfg, table, _ = setup()
        for request in ({**REQUEST, "outcome": "interrupted"}, {**REQUEST, "source": "jira"}, {**REQUEST, "version": 2}):
            with self.assertRaises(RequestRejected):
                step(cfg, "prepareIngestion", request=request)
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], "export#run-1")


class TestStart(unittest.TestCase):
    def test_an_idle_kb_starts_1_job_with_a_fixed_token_and_the_run_as_description(self):
        cfg, _, bedrock = setup()
        self.assertEqual(step(cfg, "startOrResumeIngestion", source="gitlab"), {"jobId": "job-1"})
        self.assertEqual(bedrock.started, [{"dataSourceId": DS["gitlab"], "description": RUN,
                                            "clientToken": hashlib.sha256(f"ingest#{RUN}".encode()).hexdigest()}])

    def test_a_busy_knowledge_base_answers_conflict_on_start_so_no_check_runs_first(self):
        cfg, _, bedrock = setup()
        bedrock.start_error = "ConflictException"
        self.assertEqual(step(cfg, "startOrResumeIngestion", source="gitlab"), {"busy": True})

    def test_a_start_whose_answer_was_lost_finds_its_own_job_on_the_retry(self):
        cfg, _, bedrock = setup()
        bedrock.lose_start_answer = True
        with self.assertRaises(AwsError):
            step(cfg, "startOrResumeIngestion", source="gitlab")
        bedrock.lose_start_answer = False
        self.assertEqual(step(cfg, "startOrResumeIngestion", source="gitlab"), {"jobId": "job-1"})
        self.assertEqual(len(bedrock.started), 1)  # no 2nd job

    def test_a_refused_start_releases_the_lock(self):
        cfg, table, bedrock = setup(holder=f"ingest#{RUN}")
        bedrock.start_error = "ValidationException"
        with self.assertRaises(StartRefused):
            step(cfg, "startOrResumeIngestion", source="gitlab")
        self.assertNotIn("lock#gitlab", table.items)

    def test_an_unknown_start_error_keeps_the_lock(self):
        cfg, table, bedrock = setup(holder=f"ingest#{RUN}")
        bedrock.start_error = "InternalServerException"
        with self.assertRaises(AwsError):
            step(cfg, "startOrResumeIngestion", source="gitlab")
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], f"ingest#{RUN}")


class TestFinish(unittest.TestCase):
    def _started(self, request=REQUEST):
        cfg, table, bedrock = setup()
        step(cfg, "prepareIngestion", request=request)
        step(cfg, "startOrResumeIngestion", source="gitlab")
        return cfg, table, bedrock

    def test_a_clean_job_of_a_complete_export_commits_and_publishes_the_heartbeat(self):
        cfg, table, bedrock = self._started()
        job = end_job(bedrock)
        self.assertEqual(step(cfg, "finaliseIngestion", request=REQUEST, job=job), {"outcome": "committed"})
        self.assertEqual(table.items["source#gitlab"]["jobId"], job["IngestionJobId"])
        self.assertNotIn("lock#gitlab", table.items)
        self.assertEqual(cfg.cloudwatch.calls[0]["MetricData"][0]["Dimensions"], [{"Name": "Source", "Value": "gitlab"}])

    def test_a_retry_after_the_commit_landed_is_recognised(self):
        cfg, table, bedrock = self._started()
        job = end_job(bedrock)
        step(cfg, "finaliseIngestion", request=REQUEST, job=job)
        before = dict(table.items)
        self.assertEqual(step(cfg, "finaliseIngestion", request=REQUEST, job=job), {"outcome": "committed"})
        self.assertEqual(table.items, before)

    def test_an_incomplete_export_releases_without_freshness(self):
        request = {**REQUEST, "outcome": "incomplete", "export": {**REQUEST["export"], "exportComplete": False}}
        cfg, table, bedrock = self._started(request)
        job = end_job(bedrock)
        self.assertEqual(step(cfg, "finaliseIngestion", request=request, job=job), {"outcome": "indexedIncomplete"})
        self.assertNotIn("source#gitlab", table.items)
        self.assertNotIn("lock#gitlab", table.items)

    def test_failed_documents_or_a_failed_job_release_and_raise(self):
        for status, failed in (("COMPLETE", 2), ("FAILED", 0), ("STOPPED", 0)):
            cfg, table, bedrock = self._started()
            job = end_job(bedrock, status, failed)
            with self.assertRaises(IngestionJobFailed):
                step(cfg, "finaliseIngestion", request=REQUEST, job=job)
            self.assertNotIn("lock#gitlab", table.items)
            self.assertNotIn("source#gitlab", table.items)

    def test_an_older_export_than_the_recorded_one_releases_quietly(self):
        cfg, table, bedrock = self._started()
        table.items["source#gitlab"] = {"pk": "source#gitlab", "snapshotCapturedAt": "2999-01-01T00:00:00Z", "jobId": "newer"}
        job = end_job(bedrock)
        self.assertEqual(step(cfg, "finaliseIngestion", request=REQUEST, job=job), {"outcome": "superseded"})
        self.assertEqual(table.items["source#gitlab"]["jobId"], "newer")
        self.assertNotIn("lock#gitlab", table.items)

    def test_a_heartbeat_failure_keeps_the_commit(self):
        cfg, table, bedrock = self._started()
        cfg.cloudwatch.fail = True
        job = end_job(bedrock)
        with self.assertRaises(HeartbeatFailed):
            step(cfg, "finaliseIngestion", request=REQUEST, job=job)
        self.assertEqual(table.items["source#gitlab"]["jobId"], job["IngestionJobId"])


if __name__ == "__main__":
    unittest.main()
