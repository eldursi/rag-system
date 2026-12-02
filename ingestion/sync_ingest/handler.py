"""IngestSource's 3 application steps (ADR-0022): PrepareIngestion, StartOrResumeIngestion, FinaliseIngestion.

Step Functions keeps the waits, the poll and the native job read; each step here is 1 short, idempotent
operation, so a retry after a timeout is safe. The lock is released only where the job outcome is
known; any error that leaves it unknown propagates, and the lock stays until it expires (D-134).

- ``prepareIngestion``: the trust boundary. Check the whole request, resolve the data source from
  configuration, and take the lock over from the export as ``ingest#<run>``.
- ``startOrResumeIngestion``: resume this run's job if it exists, else start it. The job is found by its
  ``description`` (the run name) on its own data source, where only the lock holder starts jobs: a
  repeated ``clientToken`` starts a new job once the first has ended (live, 2026-12-02). A busy Knowledge
  Base answers ``ConflictException`` (live, HTTP 409), so no capacity check runs first: the answer is busy.
- ``finaliseIngestion``: from the ended job the poll read, commit a clean job of a complete export and
  publish the heartbeat, or release.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
from dataclasses import dataclass

from common.ingestion_request import RequestRejected, parse
from common.lock import CommitSuperseded, DynamoSourceLock, LockLost, SourceLocked

log = logging.getLogger()
log.setLevel(logging.INFO)

BUSY = {"ConflictException", "ServiceQuotaExceededException", "ThrottlingException"}
REFUSED = {"ValidationException", "AccessDeniedException", "ResourceNotFoundException"}


class StartRefused(Exception):
    """Bedrock refused the start (4xx): no job exists, so the lock was released."""


class IngestionJobFailed(Exception):
    """The job ended FAILED or STOPPED, or COMPLETE with failed documents; the lock was released."""


class HeartbeatFailed(Exception):
    """The last complete sync is committed; only the heartbeat metric failed."""


@dataclass
class Config:
    knowledge_base_id: str
    data_sources: dict[str, str]  # source -> data source id, from configuration only
    lock: DynamoSourceLock
    bedrock: object
    cloudwatch: object
    metric_namespace: str
    metric_name: str


def owner_of(run: str) -> str:
    return f"ingest#{run}"


def _code(exc: Exception) -> str:
    response = getattr(exc, "response", None)
    return response.get("Error", {}).get("Code", "") if isinstance(response, dict) else ""


def prepare(cfg: Config, request, run: str) -> dict:
    request = parse(request)
    source = request["source"]
    if source not in cfg.data_sources:
        raise RequestRejected(f"source {source!r} is not configured")
    try:
        cfg.lock.take_over(source, request["owner"], owner_of(run))
    except SourceLocked as exc:
        raise LockLost(str(exc)) from exc
    return {"source": source, "dataSourceId": cfg.data_sources[source]}


def start_or_resume(cfg: Config, source: str, run: str) -> dict:
    data_source_id = cfg.data_sources[source]
    newest = cfg.bedrock.list_ingestion_jobs(
        knowledgeBaseId=cfg.knowledge_base_id, dataSourceId=data_source_id,
        sortBy={"attribute": "STARTED_AT", "order": "DESCENDING"}, maxResults=1,
    )["ingestionJobSummaries"]
    if newest and newest[0].get("description") == run:  # resume: a lost or repeated answer
        return {"jobId": newest[0]["ingestionJobId"]}
    try:
        job = cfg.bedrock.start_ingestion_job(
            knowledgeBaseId=cfg.knowledge_base_id, dataSourceId=data_source_id,
            clientToken=hashlib.sha256(owner_of(run).encode()).hexdigest(), description=run,
        )["ingestionJob"]
    except Exception as exc:  # noqa: BLE001 - classified by its AWS error code, else re-raised
        code = _code(exc)
        if code in BUSY:  # 1 job per Knowledge Base: wait and ask again
            return {"busy": True}
        if code in REFUSED:
            cfg.lock.release(source, owner_of(run))
            raise StartRefused(code) from exc
        raise
    log.info("started ingestion job %s for %s (%s)", job["ingestionJobId"], source, run)
    return {"jobId": job["ingestionJobId"]}


def finalise(cfg: Config, request: dict, run: str, job: dict) -> dict:
    """``request`` was checked by ``prepareIngestion`` in this run; ``job`` is the ended job as the
    poll read it (``GetIngestionJob``, Step Functions field names)."""
    source, owner, job_id = request["source"], owner_of(run), job["IngestionJobId"]
    failed = (job.get("Statistics") or {}).get("NumberOfDocumentsFailed")
    if job["Status"] != "COMPLETE" or failed != 0:
        cfg.lock.release(source, owner)
        raise IngestionJobFailed(f"job {job_id} ended {job['Status']} with {failed} failed documents")
    if not request["export"]["exportComplete"]:  # D-27: an incomplete export never moves freshness
        cfg.lock.release(source, owner)
        return {"outcome": "indexedIncomplete"}
    try:
        cfg.lock.commit(source, owner, request["export"], job_id)
    except CommitSuperseded:
        cfg.lock.release(source, owner)
        return {"outcome": "superseded"}
    try:
        cfg.cloudwatch.put_metric_data(Namespace=cfg.metric_namespace, MetricData=[
            {"MetricName": cfg.metric_name, "Dimensions": [{"Name": "Source", "Value": source}], "Value": 1, "Unit": "Count"},
        ])
    except Exception as exc:  # noqa: BLE001 - the commit stands; only monitoring failed
        raise HeartbeatFailed(str(exc)) from exc
    return {"outcome": "committed"}


def handle(cfg: Config, event: dict) -> dict:
    action, run = event["action"], event["run"]
    if action == "prepareIngestion":
        return prepare(cfg, event["request"], run)
    if action == "startOrResumeIngestion":
        return start_or_resume(cfg, event["source"], run)
    if action == "finaliseIngestion":
        return finalise(cfg, event["request"], run, event["job"])
    raise ValueError(f"unknown action {action!r}")


def lambda_handler(event, context):  # pragma: no cover - wiring only
    import boto3

    table = boto3.resource("dynamodb").Table(os.environ["CONTROL_TABLE_NAME"])
    cfg = Config(
        knowledge_base_id=os.environ["KNOWLEDGE_BASE_ID"],
        data_sources=json.loads(os.environ["DATA_SOURCES"]),
        lock=DynamoSourceLock(table, int(os.environ["SOURCE_LOCK_SECONDS"])),
        bedrock=boto3.client("bedrock-agent"),
        cloudwatch=boto3.client("cloudwatch"),
        metric_namespace=os.environ["METRIC_NAMESPACE"],
        metric_name=os.environ["METRIC_NAME"],
    )
    return handle(cfg, event)
