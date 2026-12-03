"""Python decision oracle for the TypeScript control path (ticket ingestion-typescript 03).

Runs scenario sequences through the REAL Python lock (``common/lock.py``), acceptance, finalisation and SQS
consumer over fake tables, and writes the DECISIONS they make (not bytes; D2) to
``ingestion/fixtures/oracle/control.json``: for each step the outcome, the error name, the control table after
the step, the condition expressions sent, the inspections asked, the metrics put and the runs started.
``ingestion/tests/control-oracle.test.ts`` replays the same steps on ``ingestion/aws`` and
``ingestion/handlers`` and expects the same decisions, so the fixture works without Python.
Run once from the repo root:

    python3 ingestion/oracle/gen_control_oracle.py

Deleted with the rest of the Python ingestion in ticket 06; the fixture stays.
"""
from __future__ import annotations

import json
import logging
import pathlib
import sys
from datetime import datetime, timedelta, timezone

INGESTION = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(INGESTION))

from accept_index_request.handler import accept, acquire  # noqa: E402
from common.lock import DynamoSourceLock, InspectionFailed  # noqa: E402
from finalise_index.handler import finalise  # noqa: E402
from index_consumer.handler import handle as consume  # noqa: E402
from tests.support.tables import FakeControlTable  # noqa: E402

OUT = INGESTION / "fixtures" / "oracle" / "control.json"
NOW = datetime(2026, 12, 2, 12, tzinfo=timezone.utc)
HOUR, MINUTE, ZERO = timedelta(hours=1), timedelta(minutes=1), timedelta(0)
TIMES = {"import_seconds": 45000, "index_seconds": 86400, "drain_seconds": 960}  # 12 h + 30 min, 24 h, 960 s
DATA_SOURCES = {"gitlab": "DSGITLAB01", "confluence": "DSCONFLUENCE01"}
KB = "KB1"
METRIC = {"metric_namespace": "RagIngestion/Sync", "metric_name": "LastCompleteSyncUpdated"}
STATE_MACHINE = "arn:aws:states:eu-west-1:111111111111:stateMachine:IndexSource"
REQUEST = {"source": "gitlab", "importId": "run-1", "snapshotCapturedAt": "2026-12-02T03:00:00Z",
           "importComplete": True, "partial": False}


def iso(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def ctx(name: str, start: datetime, machine: str = "ImportSource") -> dict:
    """The Step Functions context object ``$$.Execution``: the time carries milliseconds."""
    return {"Name": name, "Id": f"arn:aws:states:eu-west-1:111111111111:execution:{machine}:{name}",
            "StartTime": start.strftime("%Y-%m-%dT%H:%M:%S.123Z")}


# --- the doubles --------------------------------------------------------------------------------

class Recording(FakeControlTable):
    """The Python control table that also records every condition expression a write sends."""

    def __init__(self) -> None:
        super().__init__()
        self.conditions: list[str] = []

    def _allowed(self, pk, condition, values):
        if condition is not None:
            self.conditions.append(condition)
        return super()._allowed(pk, condition, values)


class Metrics:
    def __init__(self, error=None) -> None:
        self.error, self.calls = error, []

    def put_metric_data(self, **kwargs):
        self.calls.append(kwargs)
        if self.error:
            raise self.error


class AlreadyExists(Exception):
    pass


class FakeSfn:
    def __init__(self, fail=None, existing_input=None) -> None:
        self.calls: list[dict] = []
        self.fail, self.existing_input = fail, existing_input
        self.exceptions = type("E", (), {"ExecutionAlreadyExists": AlreadyExists})

    def describe_execution(self, executionArn):  # noqa: N803
        return {"input": self.existing_input}

    def start_execution(self, **kwargs):
        self.calls.append(kwargs)
        if self.fail:
            raise self.fail
        return {"executionArn": "arn"}


# The Python test doubles stand in for botocore's ClientError; the TypeScript fakes throw the real SDK classes
# of the same names, so the oracle records the AWS error name.
ERROR_NAMES = {"Cancelled": "TransactionCanceledException", "ConditionalCheckFailed": "ConditionalCheckFailedException"}


def error_name(exc: Exception) -> str:
    return ERROR_NAMES.get(type(exc).__name__, type(exc).__name__)


class Cancelled(Exception):
    def __init__(self, reasons):
        super().__init__("transaction cancelled")
        self.response = {"Error": {"Code": "TransactionCanceledException"},
                         "CancellationReasons": [{"Code": r} for r in reasons]}


# --- the step interpreter -----------------------------------------------------------------------

class Sim:
    def __init__(self) -> None:
        self.table = Recording()
        self.lock = DynamoSourceLock(self.table, **TIMES)
        self.inspected: list = []
        self.metrics = Metrics()
        self.sfn = FakeSfn()

    def answer(self, spec, kind):
        """An inspection answer from the step: a value, or {"raises": "InspectionFailed"}, or "forbidden"."""
        if spec == "forbidden":
            raise AssertionError("no inspection is needed")
        if isinstance(spec, dict):
            raise InspectionFailed(f"{kind} failed")
        return spec

    def previous(self, step):
        def call(arn):
            self.inspected.append(["describe", arn])
            return self.answer(step.get("describe", "forbidden"), "DescribeExecution")
        return call

    def job(self, step):
        def call(job_id):
            self.inspected.append(["job", job_id])
            return self.answer(step.get("job", "forbidden"), "Bedrock")
        return call

    def run(self, step: dict):
        op, now = step["op"], (datetime.fromisoformat(step["now"].replace("Z", "+00:00")) if "now" in step else None)
        if op == "acquire":
            return self.lock.acquire_import(step["source"], step["execution"], self.previous(step), self.job(step), now=now)
        if op == "takeOver":
            return self.lock.take_over(step["source"], step["importId"], step["execution"], now=now)
        if op == "set":
            self.table.items[step["key"]] = dict(step["item"])
            return None
        if op == "patch":
            self.table.items[step["key"]].update(step["patch"])
            return None
        if op == "remove":
            self.table.items.pop(step["key"], None)
            return None
        if op == "commit":
            return self.lock.commit(step["source"], step["owner"], step["request"], step["jobId"], now=now)
        if op == "release":
            return self.lock.release(step["source"], step["owner"])
        if op == "failNextTransaction":
            reasons, client, original = step["reasons"], self.table.meta.client, self.table.meta.client.transact_write_items

            def once(TransactItems):  # noqa: N803
                client.transact_write_items = original
                raise Cancelled(reasons)
            client.transact_write_items = once
            return None
        if op == "accept":
            return accept({"request": step["request"], "execution": step["execution"]}, DATA_SOURCES, self.lock, now=now)
        if op == "acquireEvent":
            def active_event(data_source, job):
                self.inspected.append(["dataSource", data_source])
                return self.job(step)(job)
            return acquire({"source": step["source"], "execution": step["execution"]}, DATA_SOURCES, self.lock,
                           self.previous(step), active_event, now=now)
        if op == "finalise":
            self.metrics = Metrics(ConnectionError("metric unavailable") if step.get("metricFails") else None)

            def active(source):
                self.inspected.append(["activeJob", source])
                return self.answer(step.get("active", "forbidden"), "Bedrock")
            return finalise({"request": step["request"], "execution": step["execution"], **step["outcome"]},
                            self.lock, self.metrics, active, **METRIC)
        if op == "consume":
            error = {"already": AlreadyExists(), "runtime": RuntimeError("throttled")}.get(step.get("startError"))
            existing = json.dumps(step["existingInput"]) if "existingInput" in step else json.dumps({"request": step["body"]})
            self.sfn = FakeSfn(error, existing)
            consume({"Records": [{"messageId": "m1", "body": json.dumps(step["body"])}]}, self.sfn, STATE_MACHINE)
            return None
        raise AssertionError(f"unknown op {op}")


def mask_clock(item, low: str, high: str):
    """Finalisation commits at the wall clock: an ``indexedAt`` written since the scenario began is recorded as
    ``<now>``. The fixed commit times of the scenarios are in the past."""
    if isinstance(item, dict):
        return {k: ("<now>" if k == "indexedAt" and low <= v <= high else mask_clock(v, low, high)) for k, v in item.items()}
    if isinstance(item, list):
        return [mask_clock(v, low, high) for v in item]
    return item


def play(steps: list[dict]) -> list[dict]:
    sim, out = Sim(), []
    began = iso(datetime.now(timezone.utc))
    for step in steps:
        mark = len(sim.table.conditions)
        sim.inspected, sim.metrics, sim.sfn = [], Metrics(), FakeSfn()
        record: dict = {}
        try:
            record["outcome"] = sim.run(step)
        except Exception as exc:  # noqa: BLE001 - the error name is the decision
            record["error"] = error_name(exc)
        record["table"] = {pk: dict(item) for pk, item in sorted(sim.table.items.items())}
        record = mask_clock(record, began, "9999")
        record["conditions"] = sim.table.conditions[mark:]
        record["inspected"] = sim.inspected
        record["metrics"] = sim.metrics.calls
        record["starts"] = [{"stateMachineArn": c["stateMachineArn"], "name": c["name"], "input": json.loads(c["input"])}
                            for c in sim.sfn.calls]
        out.append({**step, "result": record})
    return out


# --- the scenarios ------------------------------------------------------------------------------

def imp(name, offset=-14 * HOUR, source="gitlab", label=None) -> dict:
    """An import that acquired a free source at its start."""
    start = NOW + offset
    return {"label": label or f"import {name}", "op": "acquire", "source": source, "execution": ctx(name, start),
            "now": iso(start)}


def idx(import_name, offset=-13 * HOUR, label=None, execution_name=None) -> dict:
    start = NOW + offset
    return {"label": label or f"index {import_name}", "op": "takeOver", "source": "gitlab", "importId": import_name,
            "execution": ctx(execution_name or f"gitlab-{import_name}", start, "IndexSource"), "now": iso(start)}


def sched(describe="FAILED", job=False, name="scheduled-2", source="gitlab", label=None, **extra) -> dict:
    return {"label": label or f"schedule after {describe}", "op": "acquire", "source": source,
            "execution": ctx(name, NOW), "now": iso(NOW), "describe": describe, "job": job, **extra}


def patch(patch_, label) -> dict:
    return {"label": label, "op": "patch", "key": "lock#gitlab", "patch": patch_}


def indexed(import_name="old", offset=-13 * HOUR) -> list[dict]:
    return [imp(import_name, offset - HOUR), idx(import_name, offset)]


def commit(owner, request=REQUEST, job="job-1", label=None, now=NOW + 40 * MINUTE) -> dict:
    return {"label": label or f"commit by {owner}", "op": "commit", "source": "gitlab", "owner": owner,
            "request": request, "jobId": job, "now": iso(now)}


def held_by(owner, label=None) -> dict:
    return {"label": label or f"{owner} holds", "op": "set", "key": "lock#gitlab", "item": {
        "pk": "lock#gitlab", "lockOwner": owner, "lockExpiresAt": iso(NOW + 4 * HOUR), "acquiredAt": iso(NOW)}}


def opening() -> list[dict]:
    """The setup of the finalisation cases: run-1 imported, then taken over by gitlab-run-1."""
    return [imp("run-1", -2 * HOUR), idx("run-1", -HOUR)]


def finalise_step(outcome, request=REQUEST, label=None, **extra) -> dict:
    return {"label": label or f"finalise {sorted(outcome)}", "op": "finalise", "request": request,
            "execution": ctx("gitlab-run-1", NOW - HOUR, "IndexSource"), "outcome": outcome, **extra}


def accept_step(request=REQUEST, name="gitlab-run-1", label=None) -> dict:
    return {"label": label or "accept", "op": "accept", "request": request,
            "execution": ctx(name, NOW, "IndexSource"), "now": iso(NOW)}


CLEAN = {"IngestionJobId": "job-1", "Status": "COMPLETE", "Statistics": {"NumberOfDocumentsFailed": 0}}
BOUNDARY = 45960  # 12 h 30 min + the 960 s writer allowance, in seconds


def scenarios() -> list[dict]:
    s: list[tuple[str, list[dict]]] = []
    # Acquisition and recovery.
    s.append(("acquire a free source", [imp("scheduled-2", 0 * HOUR)]))
    s.append(("acquire again by the same execution", [imp("scheduled-2", 0 * HOUR),
                                                      {**imp("scheduled-2", 0 * HOUR, label="retry later"), "now": iso(NOW + 5 * MINUTE)},
                                                      {**imp("scheduled-2", 0 * HOUR, label="retry from another execution id"),
                                                       "execution": {**ctx("scheduled-2", NOW), "Id": "arn:other"}}]))
    s.append(("a running import keeps the source", [imp("old", -HOUR), sched("RUNNING")]))
    s.append(("a running index execution skips after its ownership expired",
              [*indexed("old", -30 * HOUR), sched("RUNNING")]))
    s.append(("a redrive pending execution is not terminated", [*indexed(), sched("PENDING_REDRIVE")]))
    s.append(("sources are owned independently", [imp("old", -10 * MINUTE, "confluence"), sched(source="gitlab", describe="FAILED")]))
    s.append(("terminated index with no active job recovers", [*indexed(), sched("SUCCEEDED", job=False)]))
    s.append(("terminated index with an active job skips", [*indexed(), sched("FAILED", job=True)]))
    s.append(("inspection failures skip", [*indexed(), sched("FAILED", job={"raises": 1}, label="bedrock inspection fails"),
                                           sched({"raises": 1}, label="describe fails")]))
    s.append(("a recorded index job is inspected by its id",
              [*indexed(), patch({"indexJobId": "JOB0000001"}, "RecordIndexJob"), sched("FAILED", job=False)]))
    s.append(("a recorded index job that still runs skips",
              [*indexed(), patch({"indexJobId": "JOB0000001"}, "RecordIndexJob"), sched("FAILED", job=True)]))
    s.append(("a missing index execution", [*indexed("old", -MINUTE), sched("ExecutionDoesNotExist", label="before expiry")]))
    s.append(("a missing index execution after its expiry", [*indexed("old", -25 * HOUR), sched("ExecutionDoesNotExist")]))
    s.append(("a missing draining import", [imp("old", -2 * HOUR), patch({"draining": True, "drainUntil": iso(NOW - MINUTE)}, "MarkDraining"),
                                            sched("ExecutionDoesNotExist", label="missing"), sched("ABORTED", label="aborted")]))
    s.append(("a missing import after expiry and drain", [imp("old", -(12 * HOUR + 50 * MINUTE)), sched("ExecutionDoesNotExist")]))
    s.append(("a succeeded import keeps its handoff allowance", [imp("old", -(11 * HOUR + 50 * MINUTE)), sched("SUCCEEDED")]))
    s.append(("an expired import waits for the writer allowance", [imp("old", -(12 * HOUR + 40 * MINUTE)), sched("TIMED_OUT")]))
    s.append(("an expired import recovers after the writer allowance", [imp("old", -(12 * HOUR + 50 * MINUTE)), sched("TIMED_OUT")]))
    s.append(("the writer allowance boundary at the second", [
        imp("old", -timedelta(seconds=BOUNDARY)), sched("TIMED_OUT", label="exactly at expiry plus drain"),
        {"label": "reset", "op": "remove", "key": "lock#gitlab"},
        imp("old", -timedelta(seconds=BOUNDARY - 1)), sched("TIMED_OUT", label="1 second early")]))
    s.append(("draining", [imp("old", -2 * HOUR), patch({"draining": True, "drainUntil": iso(NOW - MINUTE)}, "established"),
                           sched("TIMED_OUT", label="established drain recovers"),
                           {"label": "reset", "op": "remove", "key": "lock#gitlab"},
                           imp("old", -2 * HOUR), patch({"draining": True, "drainUntil": iso(NOW + 5 * MINUTE)}, "unfinished"),
                           sched("TIMED_OUT", label="unfinished drain skips")]))
    s.append(("a draining owner does not reacquire", [imp("scheduled-2", -30 * MINUTE),
                                                      patch({"draining": True, "drainUntil": iso(NOW + 5 * MINUTE)}, "MarkDraining"),
                                                      {**imp("scheduled-2", -30 * MINUTE, label="reacquire"), "now": iso(NOW)}]))
    s.append(("a record without the current fields is kept", [
        {"label": "old format", "op": "set", "key": "lock#gitlab",
         "item": {"pk": "lock#gitlab", "leaseOwner": "import#old", "leaseExpiresAt": "2999-01-01T00:00:00Z"}},
        sched("FAILED")]))
    s.append(("an unknown owner prefix is kept", [
        {"label": "manual owner", "op": "set", "key": "lock#gitlab", "item": {
            "pk": "lock#gitlab", "lockOwner": "manual#x", "executionArn": "arn:x", "lockExpiresAt": "2000-01-01T00:00:00Z"}},
        sched("FAILED")]))
    # Handoff.
    s.append(("index acceptance", [imp("old", -12 * HOUR), idx("old", 20 * MINUTE, label="near timeout"),
                                   idx("old", 20 * MINUTE, label="retry writes the same item")]))
    s.append(("a second index execution for the same import is rejected", [*indexed(), idx("old", ZERO, execution_name="replay-1")]))
    s.append(("a request for a released source is rejected", [idx("old", ZERO)]))
    s.append(("a delayed request after another import recovered", [imp("old", -(12 * HOUR + 50 * MINUTE)), sched("SUCCEEDED"), idx("old", ZERO)]))
    s.append(("an expired import still hands over", [imp("old", -13 * HOUR), idx("old", ZERO)]))
    # Commit and release.
    s.append(("commit lands", [held_by("index#run-1"), commit("index#run-1", label="landed"),
                               commit("index#run-1", label="retry of a landed commit")]))
    s.append(("commit by another owner", [held_by("exec-2"), commit("exec-1")]))
    s.append(("commit with the lock gone", [commit("exec-1")]))
    s.append(("a delayed retry after a new owner", [held_by("old"), commit("old", job="job-old"), held_by("new"),
                                                    commit("old", job="job-old", label="delayed retry")]))
    newer = {**REQUEST, "snapshotCapturedAt": "2026-12-03T03:00:00Z"}
    s.append(("an older commit is superseded", [held_by("new"), commit("new", newer, "job-new"), held_by("old"),
                                                commit("old", REQUEST, "job-old", label="older snapshot")]))
    s.append(("an equal snapshot commits again", [held_by("a"), commit("a", job="job-a"), held_by("b"),
                                                  commit("b", job="job-b", label="same snapshot, new job")]))
    s.append(("a cancellation for another reason", [held_by("exec-1"),
                                                    {"label": "conflict", "op": "failNextTransaction", "reasons": ["TransactionConflict", "None"]},
                                                    commit("exec-1")]))
    s.append(("a failed lock delete alone", [held_by("exec-1"),
                                             {"label": "lock delete fails", "op": "failNextTransaction", "reasons": ["None", "ConditionalCheckFailed"]},
                                             commit("exec-1")]))
    s.append(("a failed put is superseded", [held_by("exec-1"),
                                             {"label": "both fail", "op": "failNextTransaction", "reasons": ["ConditionalCheckFailed", "ConditionalCheckFailed"]},
                                             commit("exec-1")]))
    s.append(("an incomplete import is never committed", [held_by("exec-1"),
                                                          commit("exec-1", {**REQUEST, "importComplete": False}, label="not complete"),
                                                          commit("exec-1", REQUEST, "", label="no job id")]))
    s.append(("a partial commit sets partial", [held_by("exec-1"), commit("exec-1", {**REQUEST, "partial": True}),
                                                held_by("exec-2"), commit("exec-2", REQUEST, "job-2", label="the next clean commit clears it")]))
    s.append(("release", [held_by("nightly-1"), {"label": "release by another owner", "op": "release", "source": "gitlab", "owner": "dead-1"},
                          {"label": "release by the owner", "op": "release", "source": "gitlab", "owner": "nightly-1"},
                          {"label": "release of a free source", "op": "release", "source": "gitlab", "owner": "nightly-1"}]))
    # Acceptance.
    s.append(("accept a valid request", [imp("run-1", -5 * MINUTE), accept_step()]))
    s.append(("accept a stale request", [imp("newer", -5 * MINUTE), accept_step()]))
    s.append(("accept refuses invalid requests", [
        imp("run-1", -5 * MINUTE), accept_step({**REQUEST, "extra": 1}, label="extra key"),
        accept_step({**REQUEST, "source": "jira"}, label="unconfigured source"),
        accept_step({k: v for k, v in REQUEST.items() if k != "partial"}, label="missing key"),
        accept_step({**REQUEST, "importId": "x" * 81}, label="importId over 80"),
        accept_step({**REQUEST, "snapshotCapturedAt": "2026-12-02T03:00:00.123Z"}, label="milliseconds"),
        accept_step({**REQUEST, "importComplete": "true"}, label="string boolean"),
        accept_step(None, label="no request"), accept_step([], label="a list")]))
    s.append(("acquire event with a configured and an unconfigured source", [
        {"label": "unconfigured", "op": "acquireEvent", "source": "jira", "execution": ctx("run-2", NOW)},
        {"label": "free source", "op": "acquireEvent", "source": "confluence", "execution": ctx("run-2", NOW), "now": iso(NOW)}]))
    s.append(("acquire event inspects the holder on its own data source", [
        *indexed("old"), {"label": "recover", "op": "acquireEvent", "source": "gitlab", "execution": ctx("run-2", NOW),
                          "now": iso(NOW), "describe": "SUCCEEDED", "job": False}]))
    # Finalisation.
    for error in ("BedrockAgent.ValidationException", "BedrockAgent.AccessDeniedException", "BedrockAgent.ResourceNotFoundException",
                  "BedrockAgent.ConflictException", "BedrockAgent.ServiceQuotaExceededException", "BedrockAgent.ThrottlingException"):
        s.append((f"finalise a definitive start error {error}", [*opening(), finalise_step({"startError": error}, active=False)]))
    s.append(("finalise a start rejection with an active job", [*opening(), finalise_step({"startError": "BedrockAgent.ConflictException"}, active=True)]))
    s.append(("finalise a start rejection whose inspection fails", [*opening(), finalise_step({"startError": "BedrockAgent.ConflictException"}, active={"raises": 1})]))
    for error in ("States.Timeout", "BedrockAgent.InternalServerException", "States.TaskFailed", "BedrockAgent.ConflictExceptions"):
        s.append((f"finalise an uncertain start {error}", [*opening(), finalise_step({"startError": error})]))
    s.append(("finalise an unreadable status", [*opening(), finalise_step({"statusError": "BedrockAgent.AccessDeniedException"})]))
    for status in ("FAILED", "STOPPED"):
        s.append((f"finalise a {status} job", [*opening(), finalise_step({"job": {**CLEAN, "Status": status}})]))
    s.append(("finalise a complete job with failed documents", [*opening(), finalise_step({"job": {**CLEAN, "Statistics": {"NumberOfDocumentsFailed": 2}}}),
                                                                finalise_step({"job": {**CLEAN, "Statistics": {}}}, label="no statistics")]))
    s.append(("finalise a clean job after an incomplete import", [*opening(), finalise_step({"job": CLEAN}, {**REQUEST, "importComplete": False})]))
    s.append(("finalise a clean job after a complete import", [*opening(), finalise_step({"job": CLEAN}),
                                                               finalise_step({"job": CLEAN}, label="lost answer retry")]))
    s.append(("finalise a metric failure", [*opening(), finalise_step({"job": CLEAN}, metricFails=True)]))
    s.append(("finalise a delayed retry after a new owner", [*opening(), finalise_step({"job": CLEAN}), imp("newer", ZERO, label="a new import"),
                                                             finalise_step({"job": CLEAN}, label="delayed retry")]))
    s.append(("finalise an older import", [*opening(), {"label": "a newer record", "op": "set", "key": "source#gitlab", "item": {
        "pk": "source#gitlab", "snapshotCapturedAt": "2026-12-03T03:00:00Z", "jobId": "job-newer", "indexedAt": "x", "partial": False}},
                                           finalise_step({"job": CLEAN})]))
    s.append(("finalise a release leaves another owner alone", [*opening(), {"label": "free", "op": "remove", "key": "lock#gitlab"},
                                                                imp("run-2", ZERO), finalise_step({"job": {**CLEAN, "Status": "FAILED"}})]))
    s.append(("finalise refuses malformed outcomes", [
        *opening(), finalise_step({}, label="no result"),
        finalise_step({"job": CLEAN, "startError": "States.Timeout"}, label="two results"),
        finalise_step({"job": {**CLEAN, "Status": "IN_PROGRESS"}}, label="a job that has not ended"),
        finalise_step({"job": CLEAN}, {**REQUEST, "extra": 1}, label="invalid request")]))
    # The consumer.
    s.append(("consume a request", [{"label": "valid", "op": "consume", "body": REQUEST}]))
    s.append(("consume a duplicate", [{"label": "same input", "op": "consume", "body": REQUEST, "startError": "already"},
                                      {"label": "different input", "op": "consume", "body": REQUEST, "startError": "already",
                                       "existingInput": {"request": {**REQUEST, "partial": True}}}]))
    s.append(("consume refuses", [{"label": "any other start error", "op": "consume", "body": REQUEST, "startError": "runtime"},
                                  {"label": "no source", "op": "consume", "body": {k: v for k, v in REQUEST.items() if k != "source"}},
                                  {"label": "empty importId", "op": "consume", "body": {**REQUEST, "importId": ""}},
                                  {"label": "a list", "op": "consume", "body": [REQUEST]}]))
    s.append(("consume a long import id", [{"label": "80 characters", "op": "consume", "body": {**REQUEST, "source": "confluence", "importId": "x" * 80}},
                                           {"label": "a name at the limit", "op": "consume", "body": {**REQUEST, "importId": "y" * 73}}]))
    return [{"name": name, "steps": play(steps)} for name, steps in s]


def build() -> dict:
    return {"_comment": "Written by ingestion/oracle/gen_control_oracle.py from the Python ingestion. Decisions, not bytes (D2).",
            "scenarios": scenarios()}


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)  # the tracebacks of the expected inspection failures
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(build(), indent=1, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
    print(f"wrote {OUT}")
