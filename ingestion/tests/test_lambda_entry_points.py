"""The ``lambda_handler`` of every Lambda the sync workflows call, with boto3 replaced (``tests/support/aws.py``).

Each event has the shape of the synthesized Task that sends it (``pnpm exec cdk synth``, 2026-12-02):
AcquireImport and AcceptIndexRequest ``Payload``, FinaliseResult ``Payload``, CleanupRemovedContent ``Payload``,
the child's ImportBatch ``Payload``, and 1 SQS record for the consumer. Each environment holds exactly the
variables the construct sets (``infra/constructs/index-source-construct.ts``, ``cleanup-source-construct.ts``,
``source-import-construct.ts``), so a handler that read any other variable would fail here. The decisions
behind each handler are tested in their own modules; these tests cover the wiring only.
"""
import json
import sys
import types
import unittest
from datetime import datetime, timezone
from unittest import mock

import accept_index_request.handler as accept_handler
import cleanup_removed_content.handler as cleanup_handler
import common.handler as import_handler
import finalise_index.handler as finalise_handler
import index_consumer.handler as consumer_handler
from common.handler import Wiring
from common.lock import DynamoSourceLock
from tests.support.aws import FakeBoto3
from tests.support.runs import CONTRACTS
from tests.support.tables import FakeControlTable

REQUEST = json.loads((CONTRACTS / "sync-protocol.contract.json").read_text("utf-8"))["indexRequest"]["example"]
DATA_SOURCES = '{"gitlab": "DSGITLAB01", "confluence": "DSCONFLU01"}'
ACCEPT_ENV = {"DATA_SOURCES": DATA_SOURCES, "SYSTEM_STATE_TABLE_NAME": "control", "KNOWLEDGE_BASE_ID": "KB12345678",
              "IMPORT_OWNERSHIP_SECONDS": "45000", "INDEX_OWNERSHIP_SECONDS": "86400", "DRAIN_SECONDS": "960"}
COMMIT_ENV = {"DATA_SOURCES": DATA_SOURCES, "SYSTEM_STATE_TABLE_NAME": "control", "KNOWLEDGE_BASE_ID": "KB12345678",
              "METRIC_NAMESPACE": "RagIngestion/Sync", "METRIC_NAME": "LastCompleteSyncUpdated"}


def execution(name, machine, start="2026-12-02T03:00:00.123Z"):
    """The ``EXECUTION`` expression of ``infra/constructs/sync-steps.ts``: Id, Name, StartTime."""
    return {"Id": f"arn:aws:states:eu-west-1:111111111111:execution:{machine}:{name}", "Name": name, "StartTime": start}


def call(handler, event, env, boto3):
    with mock.patch.dict(sys.modules, boto3.modules()), mock.patch.dict("os.environ", env, clear=True):
        return handler(event, None)


def indexed_table(job_id=None) -> FakeControlTable:
    """``lock#gitlab`` owned by IndexSource ``gitlab-run-1`` (the real acquisition and acceptance)."""
    table = FakeControlTable()
    lock = DynamoSourceLock(table, import_seconds=45000, index_seconds=86400, drain_seconds=960)
    lock.acquire_import("gitlab", execution("run-1", "ImportSource", "2026-12-01T03:00:00.000Z"), None, None,
                        now=datetime(2026, 12, 1, 3, tzinfo=timezone.utc))
    lock.take_over("gitlab", "run-1", execution("gitlab-run-1", "IndexSource", "2026-12-01T03:20:00.000Z"))
    if job_id:
        table.items["lock#gitlab"]["indexJobId"] = job_id  # RecordIndexJob
    return table


class Bedrock:
    """bedrock-agent: GetIngestionJob answers ``status``; ListIngestionJobs answers 1 page of ``listed``."""

    def __init__(self, status="COMPLETE", listed=()):
        self.status, self.listed, self.calls = status, listed, []

    def get_ingestion_job(self, **kwargs):
        self.calls.append(("get", kwargs))
        return {"ingestionJob": {"ingestionJobId": kwargs["ingestionJobId"], "status": self.status}}

    def get_paginator(self, name):
        assert name == "list_ingestion_jobs"
        return self

    def paginate(self, **kwargs):
        self.calls.append(("list", kwargs))
        yield {"ingestionJobSummaries": [{"status": s} for s in self.listed]}


class StepFunctions:
    def __init__(self, status="SUCCEEDED"):
        self.status, self.described, self.started = status, [], []
        self.exceptions = types.SimpleNamespace(ExecutionAlreadyExists=type("ExecutionAlreadyExists", (Exception,), {}))

    def describe_execution(self, executionArn):  # noqa: N803 - boto3 casing
        self.described.append(executionArn)
        return {"status": self.status}

    def start_execution(self, **kwargs):
        self.started.append(kwargs)
        return {"executionArn": "arn"}


class TestAcceptanceEntryPoint(unittest.TestCase):
    def test_acquire_import_takes_a_free_source_with_the_configured_import_ownership(self):
        table = FakeControlTable()
        boto3 = FakeBoto3({"control": table}, {"stepfunctions": StepFunctions(), "bedrock-agent": Bedrock()})
        event = {"action": "acquireImport", "source": "gitlab", "execution": execution("sched-1", "ImportSource")}
        self.assertEqual(call(accept_handler.lambda_handler, event, ACCEPT_ENV, boto3), {"acquired": True})
        self.assertEqual(table.items["lock#gitlab"]["lockExpiresAt"], "2026-12-02T15:30:00Z")  # start + 45,000 s

    def test_acquire_import_reads_the_recorded_job_on_the_configured_knowledge_base_and_data_source(self):
        table, sfn, bedrock = indexed_table("JOB0000001"), StepFunctions("SUCCEEDED"), Bedrock("COMPLETE")
        boto3 = FakeBoto3({"control": table}, {"stepfunctions": sfn, "bedrock-agent": bedrock})
        event = {"action": "acquireImport", "source": "gitlab", "execution": execution("sched-1", "ImportSource")}
        self.assertEqual(call(accept_handler.lambda_handler, event, ACCEPT_ENV, boto3), {"acquired": True})
        self.assertEqual(sfn.described, [execution("gitlab-run-1", "IndexSource")["Id"]])
        self.assertEqual(bedrock.calls, [("get", {"knowledgeBaseId": "KB12345678", "dataSourceId": "DSGITLAB01",
                                                  "ingestionJobId": "JOB0000001"})])

    def test_acquire_import_skips_while_the_recorded_job_runs(self):
        table = indexed_table("JOB0000001")
        boto3 = FakeBoto3({"control": table}, {"stepfunctions": StepFunctions("FAILED"), "bedrock-agent": Bedrock("IN_PROGRESS")})
        event = {"action": "acquireImport", "source": "gitlab", "execution": execution("sched-1", "ImportSource")}
        self.assertEqual(call(accept_handler.lambda_handler, event, ACCEPT_ENV, boto3), {"acquired": False})
        self.assertEqual(table.items["lock#gitlab"]["lockOwner"], "index#gitlab-run-1")

    def test_accept_index_request_moves_ownership_with_the_configured_index_ownership(self):
        table = FakeControlTable()
        DynamoSourceLock(table, import_seconds=45000).acquire_import(
            "gitlab", execution("run-1", "ImportSource"), None, None, now=datetime(2026, 12, 2, 3, tzinfo=timezone.utc))
        boto3 = FakeBoto3({"control": table})
        event = {"action": "acceptIndexRequest", "request": REQUEST, "execution": execution("gitlab-run-1", "IndexSource")}
        self.assertEqual(call(accept_handler.lambda_handler, event, ACCEPT_ENV, boto3),
                         {"source": "gitlab", "dataSourceId": "DSGITLAB01"})
        held = table.items["lock#gitlab"]
        self.assertEqual((held["lockOwner"], held["lockExpiresAt"]), ("index#gitlab-run-1", "2026-12-03T03:00:00Z"))

    def test_an_unknown_action_is_refused(self):
        with self.assertRaises(ValueError):
            call(accept_handler.lambda_handler, {"action": "other"}, ACCEPT_ENV, FakeBoto3({"control": FakeControlTable()}))


class TestFinaliseEntryPoint(unittest.TestCase):
    def test_a_clean_job_commits_releases_and_publishes_the_configured_metric_with_a_bounded_client(self):
        table, published = indexed_table("JOB0000001"), []
        cloudwatch = types.SimpleNamespace(put_metric_data=lambda **kw: published.append(kw))
        boto3 = FakeBoto3({"control": table}, {"bedrock-agent": Bedrock(), "cloudwatch": cloudwatch})
        event = {"job": {"IngestionJobId": "JOB0000001", "Status": "COMPLETE", "Statistics": {"NumberOfDocumentsFailed": 0}},
                 "request": REQUEST, "execution": execution("gitlab-run-1", "IndexSource")}
        out = call(finalise_handler.lambda_handler, event, COMMIT_ENV, boto3)
        self.assertEqual(out, {"status": "indexed", "freshnessUpdated": True, "metricPublished": True})
        self.assertNotIn("lock#gitlab", table.items)
        self.assertEqual(table.items["source#gitlab"]["jobId"], "JOB0000001")
        self.assertEqual([(p["Namespace"], p["MetricData"][0]["MetricName"]) for p in published],
                         [("RagIngestion/Sync", "LastCompleteSyncUpdated")])
        self.assertEqual(boto3.client_config["cloudwatch"]["retries"], {"total_max_attempts": 2, "mode": "standard"})

    def test_exhausted_capacity_retries_list_only_active_jobs_of_the_configured_data_source(self):
        table, bedrock = indexed_table(), Bedrock(listed=())
        boto3 = FakeBoto3({"control": table}, {"bedrock-agent": bedrock, "cloudwatch": object()})
        event = {"startError": "BedrockAgent.ConflictException", "request": REQUEST, "execution": execution("gitlab-run-1", "IndexSource")}
        out = call(finalise_handler.lambda_handler, event, COMMIT_ENV, boto3)
        self.assertEqual(out, {"status": "released", "reason": "startRejected", "freshnessUpdated": False})
        self.assertEqual(bedrock.calls, [("list", {"knowledgeBaseId": "KB12345678", "dataSourceId": "DSGITLAB01", "filters": [
            {"attribute": "STATUS", "operator": "EQ", "values": ["IN_PROGRESS", "STARTING", "STOPPING"]}]})])


class TestCleanupEntryPoint(unittest.TestCase):
    def test_the_source_allowlist_reaches_the_cleanup(self):
        table = FakeControlTable()
        table.items["lock#gitlab"] = {"pk": "lock#gitlab", "lockOwner": "import#exec-1", "lockExpiresAt": "2999-01-01T00:00:00Z"}
        boto3 = FakeBoto3({"control": table}, {"s3": object()})
        env = {"SOURCE_NAME": "gitlab", "S3_BUCKET": "corpus", "SYSTEM_STATE_TABLE_NAME": "control"}
        context = types.SimpleNamespace(aws_request_id="invocation-1", get_remaining_time_in_millis=lambda: 600_000)
        with mock.patch.object(cleanup_handler, "load_allowlist", return_value=("group/project",)) as allowlist, \
                mock.patch.object(cleanup_handler, "cleanup_removed_content", return_value={"status": "done", "unrepaired": 0}) as clean, \
                mock.patch.dict(sys.modules, boto3.modules()), mock.patch.dict("os.environ", env, clear=True):
            out = cleanup_handler.lambda_handler({"source": "gitlab", "owner": "import#exec-1"}, context)
        self.assertEqual(out, {"status": "done", "unrepaired": 0})
        allowlist.assert_called_once_with("allowed-projects.json")
        adapter = clean.call_args.args[0]
        self.assertEqual(adapter.projects_or_spaces, ("group/project",))
        self.assertEqual(boto3.regions, ["eu-west-1"])


class TestConsumerEntryPoint(unittest.TestCase):
    def test_1_message_starts_1_run_on_the_configured_machine(self):
        sfn = StepFunctions()
        arn = "arn:aws:states:eu-west-1:111111111111:stateMachine:IndexSource"
        event = {"Records": [{"messageId": "m1", "body": json.dumps(REQUEST)}]}
        call(consumer_handler.lambda_handler, event, {"STATE_MACHINE_ARN": arn}, FakeBoto3(clients={"stepfunctions": sfn}))
        self.assertEqual([(s["stateMachineArn"], s["name"]) for s in sfn.started], [(arn, "gitlab-run-1")])


class TestImporterEntryPoint(unittest.TestCase):
    """``common.handler.run_import``, the body of both importers' ``lambda_handler``."""

    def test_1_import_batch_gets_the_configured_table_bucket_source_and_last_sync(self):
        table = FakeControlTable()
        table.items["source#gitlab"] = {"pk": "source#gitlab", "snapshotCapturedAt": "2026-12-01T03:00:00Z"}
        reads = []

        class S3:
            exceptions = types.SimpleNamespace(NoSuchKey=KeyError)

            def get_object(self, **kwargs):
                reads.append(kwargs)
                raise KeyError(kwargs["Key"])

        boto3 = FakeBoto3({"control": table}, {"s3": S3()})
        env = {"S3_BUCKET": "corpus", "EXACT_TABLE_NAME": "exact", "SOURCE_NAME": "gitlab", "SYSTEM_STATE_TABLE_NAME": "control",
               "REQUESTS_PER_MINUTE": "200", "CONCURRENCY": "4"}
        built = []
        wiring = Wiring(adapter=object(), store=object())
        event = {"source": "gitlab", "projectOrSpace": "group/project", "owner": "import#exec-1"}
        context = types.SimpleNamespace(get_remaining_time_in_millis=lambda: 600_000)
        with mock.patch.object(import_handler, "import_batch", return_value={"status": "complete", "partial": False}) as batch:
            out = call(lambda e, c: import_handler.run_import(e, context, lambda s, r: built.append((s, r)) or wiring), event, env, boto3)
        self.assertEqual(out, {"status": "complete", "partial": False})
        args, kwargs = batch.call_args
        self.assertEqual(args[:4], (event, context, "gitlab", wiring))
        self.assertEqual(args[4].holder("gitlab"), {})  # the configured control table
        self.assertEqual(args[5].read("group/project"), (None, None))
        self.assertEqual(reads, [{"Bucket": "corpus", "Key": "ingestion-state/gitlab/scopes/group%2Fproject.json"}])
        self.assertEqual(kwargs["last_sync"], "2026-12-01T03:00:00Z")
        self.assertIs(kwargs["retry"], built[0][1])
        self.assertIs(built[0][0], boto3)


if __name__ == "__main__":
    unittest.main()
