"""The engine's S3 store and KB trigger, shared by every source (D-50).

The boto3 clients come in from the handler, so this module imports no boto3 and tests can pass
fakes. The KB trigger is StartIngestionJob.
"""
from __future__ import annotations

import logging

from .engine import content_type_for

log = logging.getLogger(__name__)


class S3ObjectStore:
    """The one ObjectStore over a single bucket. Content type follows the key's extension."""

    def __init__(self, s3_client, bucket: str) -> None:
        self._s3 = s3_client
        self._bucket = bucket

    def get(self, key: str) -> bytes | None:
        try:
            return self._s3.get_object(Bucket=self._bucket, Key=key)["Body"].read()
        except self._s3.exceptions.NoSuchKey:
            return None

    def put(self, key: str, body: bytes) -> None:
        self._s3.put_object(Bucket=self._bucket, Key=key, Body=body, ContentType=content_type_for(key))

    def delete(self, key: str) -> None:
        # S3 DeleteObject is idempotent (deleting a missing key returns 204) - safe for re-runs.
        self._s3.delete_object(Bucket=self._bucket, Key=key)


class BedrockKbSync:
    """KbSync that triggers the managed KB's incremental S3 sync."""

    def __init__(self, bedrock_agent_client, knowledge_base_id: str, data_source_id: str) -> None:
        self._client = bedrock_agent_client
        self._kb_id = knowledge_base_id
        self._ds_id = data_source_id

    def start_ingest(self) -> bool:
        # Called on every run (common.engine). A job already running raises ConflictException:
        # benign (a sync is in flight), so it reports False; any other error fails the run.
        try:
            self._client.start_ingestion_job(knowledgeBaseId=self._kb_id, dataSourceId=self._ds_id)
        except getattr(self._client, "exceptions", _NoExceptions).ConflictException:
            log.info("KB ingestion job already running kb=%s ds=%s; skipping", self._kb_id, self._ds_id)
            return False
        log.info("triggered KB ingestion job kb=%s ds=%s", self._kb_id, self._ds_id)
        return True


class NoopKbSync:
    """KbSync when the Step Functions sync workflow owns StartIngestionJob (one sync owner): the
    export only writes evidence and reports that it started no job."""

    def start_ingest(self) -> bool:
        return False


class _NoExceptions:
    # Fallback so the except clause is well-typed even if a client lacks `.exceptions`.
    class ConflictException(Exception):
        pass


def kb_sync(session, env, knowledge_base_id: str, data_source_id: str):
    """TRIGGER_INGESTION=false means the Step Functions sync workflow owns StartIngestionJob."""
    if env.get("TRIGGER_INGESTION", "true").lower() == "false":
        return NoopKbSync()
    return BedrockKbSync(session.client("bedrock-agent"), knowledge_base_id, data_source_id)
