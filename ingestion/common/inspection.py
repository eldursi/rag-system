"""The inspections of ownership recovery and safe release (D-265): Step Functions DescribeExecution and
Bedrock GetIngestionJob or ListIngestionJobs. Only service and connection errors become
:class:`InspectionFailed`; any other error is a coding error and propagates."""
from __future__ import annotations

from .lock import EXECUTION_MISSING, InspectionFailed

ACTIVE_JOB_STATUSES = frozenset({"STARTING", "IN_PROGRESS", "STOPPING"})
ENDED_JOB_STATUSES = frozenset({"COMPLETE", "FAILED", "STOPPED"})


def execution_status(sfn, arn: str) -> str:
    """DescribeExecution's status, or :data:`EXECUTION_MISSING`: the execution was deleted (90 days after it
    closed) or is too new to read (eventual consistency); the lock decides which. Any other service or
    connection error is a failed inspection."""
    from botocore.exceptions import BotoCoreError, ClientError

    try:
        response = sfn.describe_execution(executionArn=arn)
    except ClientError as exc:
        # https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html (90-day retention),
        # https://docs.aws.amazon.com/step-functions/latest/apireference/API_DescribeExecution.html (eventually consistent)
        if exc.response["Error"]["Code"] == "ExecutionDoesNotExist":
            return EXECUTION_MISSING
        raise InspectionFailed(f"DescribeExecution {arn}: {exc}") from exc
    except BotoCoreError as exc:
        raise InspectionFailed(f"DescribeExecution {arn}: {exc}") from exc
    return response["status"]


def bedrock_has_active_job(bedrock, knowledge_base_id: str, data_source_id: str, job_id: str | None = None) -> bool:
    """Whether ``job_id`` has not ended (GetIngestionJob; only COMPLETE, FAILED and STOPPED have), or, with no
    ``job_id`` or when GetIngestionJob answers ResourceNotFoundException for it, whether 1 complete
    ListIngestionJobs inspection of the data source finds an active job. Any other service or connection error is a
    failed inspection, never "no active job"."""
    from botocore.exceptions import BotoCoreError, ClientError

    try:
        if job_id:
            try:
                job = bedrock.get_ingestion_job(knowledgeBaseId=knowledge_base_id, dataSourceId=data_source_id, ingestionJobId=job_id)
                return job["ingestionJob"]["status"] not in ENDED_JOB_STATUSES
            except ClientError as exc:
                if exc.response["Error"]["Code"] != "ResourceNotFoundException":
                    raise
        # Only the active jobs, not the whole history: 1 STATUS filter, EQ, up to 10 values
        # (https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_IngestionJobFilter.html). The page does
        # not say how several values combine; a live read on 2026-12-02 returned COMPLETE jobs for
        # ["COMPLETE", "FAILED"] and none for ["FAILED"], so they are OR-ed. The status is checked again here.
        pages = bedrock.get_paginator("list_ingestion_jobs").paginate(
            knowledgeBaseId=knowledge_base_id, dataSourceId=data_source_id,
            filters=[{"attribute": "STATUS", "operator": "EQ", "values": sorted(ACTIVE_JOB_STATUSES)}])
        for page in pages:
            if any(job["status"] in ACTIVE_JOB_STATUSES for job in page["ingestionJobSummaries"]):
                return True
    except (BotoCoreError, ClientError) as exc:
        raise InspectionFailed(f"Bedrock inspection of {data_source_id} {job_id or '(all jobs)'}: {exc}") from exc
    return False
