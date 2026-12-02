"""The acceptance Lambda: the indexing request's validation and ownership boundary, and ImportSource's
scheduled acquisition (D-265 reuses this Lambda for both)."""
import json
import sys
import types
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

from accept_index_request.handler import accept, acquire
from common.inspection import bedrock_has_active_job, execution_status
from common.index_request import RequestRejected, parse
from common.lock import EXECUTION_MISSING, DynamoSourceLock, InspectionFailed, LockLost
from tests.support.runs import CONTRACTS
from tests.support.tables import FakeControlTable

REQUEST = json.loads((CONTRACTS / "sync-protocol.contract.json").read_text("utf-8"))["indexRequest"]["example"]
NOW = datetime(2026, 11, 19, 3, 5, tzinfo=timezone.utc)
DATA_SOURCES = {"gitlab": "DSGITLAB01"}


def execution(name, start=NOW, machine="IndexSource"):
    return {"Name": name, "Id": f"arn:aws:states:eu-west-1:111111111111:execution:{machine}:{name}",
            "StartTime": start.strftime("%Y-%m-%dT%H:%M:%S.000Z")}


def lock(table):
    return DynamoSourceLock(table, import_seconds=45000, index_seconds=86400, drain_seconds=960)


def imported(table, name=REQUEST["importId"], start=NOW - timedelta(minutes=5)):
    event = {"source": "gitlab", "execution": execution(name, start, machine="ImportSource")}
    assert acquire(event, DATA_SOURCES, lock(table), None, None, now=start) == {"acquired": True}


class TestIndexRequest(unittest.TestCase):
    def test_the_contract_example_is_a_valid_request(self):
        self.assertEqual(parse(REQUEST), REQUEST)

    def test_every_malformed_request_is_rejected(self):
        bad = [
            None, [], {**REQUEST, "version": 1}, {k: v for k, v in REQUEST.items() if k != "partial"},
            {**REQUEST, "source": ""}, {**REQUEST, "importId": 7}, {**REQUEST, "importId": "x" * 81},
            {**REQUEST, "importComplete": "true"}, {**REQUEST, "partial": 0},
            {**REQUEST, "snapshotCapturedAt": "2026-11-19T03:00:04.123Z"}, {**REQUEST, "snapshotCapturedAt": "yesterday"},
        ]
        for request in bad:
            with self.subTest(request=request), self.assertRaises(RequestRejected):
                parse(request)


class TestAccept(unittest.TestCase):
    def test_valid_request_transfers_only_its_import_ownership(self):
        table = FakeControlTable()
        imported(table)
        run = execution("gitlab-run-1")
        result = accept({"request": REQUEST, "execution": run}, DATA_SOURCES, lock(table), now=NOW)
        self.assertEqual(result, {"source": "gitlab", "dataSourceId": "DSGITLAB01"})
        held = table.items["lock#gitlab"]
        self.assertEqual((held["lockOwner"], held["executionArn"], held["lockExpiresAt"]),
                         ("index#gitlab-run-1", run["Id"], "2026-11-20T03:05:00Z"))

    def test_stale_request_cannot_take_a_newer_import_ownership(self):
        table = FakeControlTable()
        imported(table, name="newer")
        before = dict(table.items["lock#gitlab"])
        with self.assertRaises(LockLost):
            accept({"request": REQUEST, "execution": execution("gitlab-run-1")}, DATA_SOURCES, lock(table), now=NOW)
        self.assertEqual(table.items["lock#gitlab"], before)

    def test_invalid_request_cannot_take_ownership(self):
        table = FakeControlTable()
        imported(table)
        before = dict(table.items["lock#gitlab"])
        for request in ({**REQUEST, "extra": 1}, {**REQUEST, "source": "jira"}):
            with self.subTest(request=request), self.assertRaises(RequestRejected):
                accept({"request": request, "execution": execution("gitlab-run-1")}, DATA_SOURCES, lock(table), now=NOW)
        self.assertEqual(table.items["lock#gitlab"], before)


class TestAcquire(unittest.TestCase):
    def test_an_unconfigured_source_is_refused_before_any_write(self):
        table = FakeControlTable()
        with self.assertRaises(ValueError):
            acquire({"source": "jira", "execution": execution("run-2", machine="ImportSource")}, DATA_SOURCES,
                    lock(table), None, None, now=NOW)
        self.assertEqual(table.items, {})

    def test_a_held_source_is_inspected_on_its_own_data_source(self):
        table = FakeControlTable()
        imported(table)
        accept({"request": REQUEST, "execution": execution("gitlab-run-1")}, DATA_SOURCES, lock(table), now=NOW)
        inspected = []
        out = acquire({"source": "gitlab", "execution": execution("run-2", NOW + timedelta(hours=1), "ImportSource")},
                      DATA_SOURCES, lock(table), lambda arn: inspected.append(arn) or "SUCCEEDED",
                      lambda data_source, job: inspected.append((data_source, job)) or False, now=NOW + timedelta(hours=1))
        self.assertEqual(out, {"acquired": True})
        self.assertEqual(inspected, [execution("gitlab-run-1")["Id"], ("DSGITLAB01", None)])

    def test_a_just_started_index_execution_that_describe_cannot_find_yet_is_not_taken_over(self):
        # DescribeExecution is eventually consistent (API reference), so a running IndexSource that has
        # just accepted may read as ExecutionDoesNotExist; no job is started or recorded yet.
        table = FakeControlTable()
        imported(table)
        accept({"request": REQUEST, "execution": execution("gitlab-run-1")}, DATA_SOURCES, lock(table), now=NOW)

        def missing(executionArn):  # noqa: N803
            raise ClientError("ExecutionDoesNotExist")
        sfn = types.SimpleNamespace(describe_execution=missing)
        with mock.patch.dict(sys.modules, BOTOCORE):
            out = acquire({"source": "gitlab", "execution": execution("run-2", NOW + timedelta(minutes=1), "ImportSource")},
                          DATA_SOURCES, lock(table), lambda arn: execution_status(sfn, arn),
                          lambda data_source, job: bedrock_has_active_job(Pages([["COMPLETE"]]), "KB1", data_source, job),
                          now=NOW + timedelta(minutes=1))
        self.assertEqual(out, {"acquired": False})
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], "index#gitlab-run-1")


class ClientError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.response = {"Error": {"Code": code}}


class BotoCoreError(Exception):
    pass


BOTOCORE = {"botocore": types.ModuleType("botocore"), "botocore.exceptions": types.SimpleNamespace(
    ClientError=ClientError, BotoCoreError=BotoCoreError)}


class Pages:
    def __init__(self, pages):
        self.pages, self.calls = pages, []

    def get_paginator(self, name):
        assert name == "list_ingestion_jobs"
        return self

    def paginate(self, **kwargs):
        self.calls.append(kwargs)
        for page in self.pages:
            if isinstance(page, Exception):
                raise page
            yield {"ingestionJobSummaries": [{"status": s} for s in page]}


class Job:
    """GetIngestionJob of 1 known job: answers ``status`` or raises ``error``."""

    def __init__(self, status="COMPLETE", error=None):
        self.status, self.error, self.calls = status, error, []

    def get_ingestion_job(self, **kwargs):
        self.calls.append(kwargs)
        if self.error:
            raise self.error
        return {"ingestionJob": {"ingestionJobId": kwargs["ingestionJobId"], "status": self.status}}

    def get_paginator(self, name):
        raise AssertionError("a recorded job is read by its id, not listed")


class TestInspections(unittest.TestCase):
    """The inspections read every page and turn only service and connection errors into InspectionFailed."""

    def test_an_active_job_on_any_page_is_found(self):
        with mock.patch.dict(sys.modules, BOTOCORE):
            for status in ("STARTING", "IN_PROGRESS", "STOPPING"):
                client = Pages([["COMPLETE", "FAILED"], ["STOPPED", status]])
                self.assertTrue(bedrock_has_active_job(client, "KB1", "DS1"))
            client = Pages([["COMPLETE"], ["FAILED", "STOPPED"]])
            self.assertFalse(bedrock_has_active_job(client, "KB1", "DS1"))
        # Only the active jobs are requested (the filter's values are OR-ed; checked live 2026-12-02).
        self.assertEqual(client.calls, [{"knowledgeBaseId": "KB1", "dataSourceId": "DS1", "filters": [
            {"attribute": "STATUS", "operator": "EQ", "values": ["IN_PROGRESS", "STARTING", "STOPPING"]}]}])

    def test_a_recorded_job_is_read_by_its_id_and_only_a_terminal_status_is_finished(self):
        with mock.patch.dict(sys.modules, BOTOCORE):
            for status, active in (("STARTING", True), ("IN_PROGRESS", True), ("STOPPING", True), ("COMPLETE", False),
                                   ("FAILED", False), ("STOPPED", False), ("SOMETHING_NEW", True)):
                client = Job(status)
                self.assertEqual(bedrock_has_active_job(client, "KB1", "DS1", "JOB0000001"), active, status)
            self.assertEqual(client.calls, [{"knowledgeBaseId": "KB1", "dataSourceId": "DS1", "ingestionJobId": "JOB0000001"}])

    def test_an_unreadable_recorded_job_is_a_failed_inspection(self):
        with mock.patch.dict(sys.modules, BOTOCORE):
            for error in (ClientError("ThrottlingException"), ClientError("AccessDeniedException"), BotoCoreError("timeout")):
                with self.subTest(error=error), self.assertRaises(InspectionFailed):
                    bedrock_has_active_job(Job(error=error), "KB1", "DS1", "JOB0000001")

    def test_a_recorded_job_that_is_not_found_falls_back_to_the_active_job_listing(self):
        with mock.patch.dict(sys.modules, BOTOCORE):
            for pages, active in (([["COMPLETE"]], False), ([["IN_PROGRESS"]], True)):
                client = Job(error=ClientError("ResourceNotFoundException"))
                client.get_paginator = Pages(pages).get_paginator
                self.assertEqual(bedrock_has_active_job(client, "KB1", "DS1", "JOB0000001"), active, pages)
            client = Job(error=ClientError("ResourceNotFoundException"))
            client.get_paginator = Pages([["COMPLETE"], ClientError("ThrottlingException")]).get_paginator
            with self.assertRaises(InspectionFailed):
                bedrock_has_active_job(client, "KB1", "DS1", "JOB0000001")

    def test_an_incomplete_listing_is_a_failed_inspection(self):
        with mock.patch.dict(sys.modules, BOTOCORE):
            for error in (ClientError("ThrottlingException"), BotoCoreError("read timeout")):
                with self.subTest(error=error), self.assertRaises(InspectionFailed):
                    bedrock_has_active_job(Pages([["COMPLETE"], error]), "KB1", "DS1")

    def test_a_coding_error_is_not_a_failed_inspection(self):
        with mock.patch.dict(sys.modules, BOTOCORE), self.assertRaises(KeyError):
            bedrock_has_active_job(Pages([KeyError("ingestionJobSummaries")]), "KB1", "DS1")

    def test_execution_status_reads_describe_execution(self):
        sfn = types.SimpleNamespace(describe_execution=lambda executionArn: {"status": "TIMED_OUT", "executionArn": executionArn})
        with mock.patch.dict(sys.modules, BOTOCORE):
            self.assertEqual(execution_status(sfn, "arn:1"), "TIMED_OUT")

    def test_a_missing_execution_is_reported_as_missing_not_as_ended(self):
        # Missing: deleted 90 days after it closed, or just started (eventual consistency). The lock decides.
        def missing(executionArn):  # noqa: N803
            raise ClientError("ExecutionDoesNotExist")
        with mock.patch.dict(sys.modules, BOTOCORE):
            self.assertEqual(execution_status(types.SimpleNamespace(describe_execution=missing), "arn:1"), EXECUTION_MISSING)

    def test_other_describe_execution_errors_are_failed_inspections(self):
        with mock.patch.dict(sys.modules, BOTOCORE):
            for error in (ClientError("AccessDeniedException"), ClientError("ThrottlingException"),
                          BotoCoreError("read timeout")):
                def describe(executionArn, error=error):  # noqa: N803
                    raise error
                with self.subTest(error=error), self.assertRaises(InspectionFailed):
                    execution_status(types.SimpleNamespace(describe_execution=describe), "arn:1")


if __name__ == "__main__":
    unittest.main()
