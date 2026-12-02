"""SQS consumer of ingestion requests (ADR-0022).

1 message is 1 ingestion request (``ingestionRequest`` in ``contracts/sync-protocol.contract.json``),
sent by a source after its whole export. The consumer reads only ``source`` and ``exportId`` and starts 1
IngestSource run named ``<source>-<export id>`` with the request as input; IngestSource's
``PrepareIngestion`` checks the whole request (the 1 trust boundary, also for a replay). A duplicate message cannot
start a second run: Step Functions accepts the same name and input while that run is open, and refuses a
reused name after it closed or with another input (``ExecutionAlreadyExists``). The consumer then compares
the stored input: the same request is a duplicate; a different one fails the message. Any other error
fails the message, so SQS retries it and then moves it to the DLQ.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os

log = logging.getLogger()
log.setLevel(logging.INFO)


NAME_LIMIT = 80  # Step Functions execution name limit


def execution_name(source: str, export_id: str) -> str:
    name = f"{source}-{export_id}"
    if len(name) <= NAME_LIMIT:
        return name
    return f"{source}-{hashlib.sha256(export_id.encode()).hexdigest()[: NAME_LIMIT - len(source) - 1]}"


def handle(event: dict, sfn, state_machine_arn: str) -> None:
    for record in event["Records"]:
        request = json.loads(record["body"])
        # Only what the run name needs; IngestSource's PrepareIngestion checks the whole request.
        if not isinstance(request, dict) or not all(isinstance(request.get(k), str) and request[k] for k in ("source", "exportId")):
            raise ValueError("an ingestion request needs a source and an exportId")
        name = execution_name(request["source"], request["exportId"])
        run_input = json.dumps({"request": request}, sort_keys=True)
        try:
            sfn.start_execution(stateMachineArn=state_machine_arn, name=name, input=run_input)
            log.info("started ingestion %s (%s)", name, request.get("correlationId"))
        except sfn.exceptions.ExecutionAlreadyExists:
            # The name exists. Only the same input makes this a duplicate; a different request under the
            # same name fails the message, so it reaches the DLQ and its alarm.
            arn = f"{state_machine_arn.replace(':stateMachine:', ':execution:')}:{name}"
            existing = json.loads(sfn.describe_execution(executionArn=arn)["input"])
            if existing != json.loads(run_input):
                raise ValueError(f"run {name} exists with a different request") from None
            log.info("ingestion %s already exists; duplicate request (%s)", name, request.get("correlationId"))


def lambda_handler(event, context):  # pragma: no cover - wiring only
    import boto3

    handle(event, boto3.client("stepfunctions"), os.environ["STATE_MACHINE_ARN"])
