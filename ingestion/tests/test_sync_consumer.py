"""The SQS consumer (ADR-0022): 1 ingestion request starts 1 IngestSource run with a fixed name."""
from __future__ import annotations

import json
import unittest

from sync_consumer.handler import execution_name, handle
from tests.support.runs import CONTRACTS

CONTRACT = json.loads((CONTRACTS / "sync-protocol.contract.json").read_text("utf-8"))["ingestionRequest"]
ARN = "arn:aws:states:eu-west-1:111111111111:stateMachine:IngestSource"
REQUEST = CONTRACT["example"]


class AlreadyExists(Exception):
    pass


class FakeSfn:
    def __init__(self, fail: Exception | None = None) -> None:
        self.calls: list[dict] = []
        self.fail = fail
        self.existing_input = json.dumps({"request": REQUEST})
        self.exceptions = type("E", (), {"ExecutionAlreadyExists": AlreadyExists})

    def describe_execution(self, executionArn):  # noqa: N803
        return {"input": self.existing_input}

    def start_execution(self, **kwargs):
        self.calls.append(kwargs)
        if self.fail:
            raise self.fail
        return {"executionArn": "arn"}


def message(request) -> dict:
    return {"Records": [{"messageId": "m1", "body": json.dumps(request)}]}


class TestSyncConsumer(unittest.TestCase):
    def test_a_request_starts_1_run_named_after_source_and_export_with_the_request_as_input(self):
        sfn = FakeSfn()
        handle(message(REQUEST), sfn, ARN)
        self.assertEqual(sfn.calls, [{"stateMachineArn": ARN, "name": "gitlab-run-1", "input": json.dumps({"request": REQUEST}, sort_keys=True)}])

    def test_a_duplicate_message_gives_the_same_name_and_input(self):
        first, second = FakeSfn(), FakeSfn()
        handle(message(REQUEST), first, ARN)
        handle(message(dict(reversed(list(REQUEST.items())))), second, ARN)
        self.assertEqual(first.calls, second.calls)

    def test_an_already_started_run_with_the_same_request_is_a_duplicate(self):
        handle(message(REQUEST), FakeSfn(fail=AlreadyExists()), ARN)

    def test_the_same_name_with_a_different_request_fails_the_message(self):
        sfn = FakeSfn(fail=AlreadyExists())
        sfn.existing_input = json.dumps({"request": {**REQUEST, "outcome": "incomplete"}})
        with self.assertRaisesRegex(ValueError, "different request"):
            handle(message(REQUEST), sfn, ARN)

    def test_any_other_start_error_fails_the_message_so_sqs_retries_then_dead_letters_it(self):
        with self.assertRaises(RuntimeError):
            handle(message(REQUEST), FakeSfn(fail=RuntimeError("throttled")), ARN)

    def test_a_message_without_a_source_or_an_export_id_is_refused(self):
        for request in ({k: v for k, v in REQUEST.items() if k != "source"}, {**REQUEST, "exportId": ""}, [REQUEST]):
            with self.assertRaises(ValueError):
                handle(message(request), FakeSfn(), ARN)

    def test_a_long_export_id_gives_a_stable_name_within_80_characters(self):
        name = execution_name("confluence", "x" * 80)
        self.assertLessEqual(len(name), 80)
        self.assertTrue(name.startswith("confluence-"))
        self.assertEqual(name, execution_name("confluence", "x" * 80))
        self.assertNotEqual(name, execution_name("confluence", "x" * 79 + "y"))


if __name__ == "__main__":
    unittest.main()
