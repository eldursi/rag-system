"""boto3-backed implementations of the ports.

Imported only by handler.py / live runs, not by tests (which use fakes), so test collection needs
no boto3 and makes zero AWS calls. The managed KB sync operation is live-confirmed as
StartIngestionJob; real GitLab projects and target-account IAM remain pre-launch configuration.
"""
from __future__ import annotations

import logging

from . import content
from .models import Identifier, SourceDoc

log = logging.getLogger(__name__)

# Reader and writer intentionally share this persisted row contract. Increment only with a
# migration plan: unversioned title-only rows must never be mistaken for answerable evidence.
EXACT_EVIDENCE_VERSION = 1


class S3ObjectStore:
    """ObjectStore over a single bucket."""

    def __init__(self, s3_client, bucket: str) -> None:
        self._s3 = s3_client
        self._bucket = bucket

    def get_text(self, key: str) -> str | None:
        try:
            resp = self._s3.get_object(Bucket=self._bucket, Key=key)
            return resp["Body"].read().decode("utf-8")
        except self._s3.exceptions.NoSuchKey:
            return None

    def put_text(self, key: str, body: str, content_type: str) -> None:
        self._s3.put_object(
            Bucket=self._bucket, Key=key, Body=body.encode("utf-8"), ContentType=content_type
        )

    def delete(self, key: str) -> None:
        # S3 DeleteObject is idempotent (deleting a missing key returns 204) - safe for re-runs.
        self._s3.delete_object(Bucket=self._bucket, Key=key)


class DynamoExactIndex:
    """ExactIndex over the DynamoDB exact table. Item shape MUST match what DynamoExactLookup
    reads (src/adapters/dynamo/dynamo-exact-lookup.ts): partition key 'pk' = ``kind#value``,
    plus ``text`` / ``sourceUri`` / ``title``."""

    def __init__(self, dynamo_table, partition_key: str = "pk") -> None:
        self._table = dynamo_table
        self._pk = partition_key

    def put_identifier(self, identifier: Identifier, doc: SourceDoc) -> None:
        text = content.exact_evidence_text(doc)
        if not text.strip():
            raise ValueError(f"cannot write empty exact evidence for {identifier.key}")
        self._table.put_item(
            Item={
                self._pk: identifier.key,
                "exactEvidenceVersion": EXACT_EVIDENCE_VERSION,
                # 'text' is required by the lookup adapter and is the deterministic Markdown
                # evidence itself, not merely a title. See tests/fixtures/exact_index_contract.json.
                "text": text,
                "title": doc.title,
                "sourceUri": doc.url,
                "repo": doc.repo,
                "path": doc.path,
            }
        )

    def delete_identifier(self, identifier: Identifier) -> None:
        self._table.delete_item(Key={self._pk: identifier.key})


class BedrockKbSync:
    """KbSync that triggers the managed KB's incremental S3 sync."""

    def __init__(self, bedrock_agent_client, knowledge_base_id: str, data_source_id: str) -> None:
        self._client = bedrock_agent_client
        self._kb_id = knowledge_base_id
        self._ds_id = data_source_id

    def start_ingest(self) -> None:
        # [VERIFY] operation name/shape for the managed KB at the gate (ADR-0011). The standard
        # Bedrock Agent operation is StartIngestionJob(knowledgeBaseId, dataSourceId).
        # Wired against the standard name; confirm live in the target account.
        #
        # The trigger is UNCONDITIONAL nightly (sync.py / Codex H3). If a previous job is still
        # running, the API raises ConflictException - that is benign here (a sync is already in
        # flight), so swallow it; any other error propagates so the run fails loudly.
        try:
            self._client.start_ingestion_job(
                knowledgeBaseId=self._kb_id, dataSourceId=self._ds_id
            )
            log.info("triggered KB ingestion job kb=%s ds=%s", self._kb_id, self._ds_id)
        except getattr(self._client, "exceptions", _NoExceptions).ConflictException:
            log.info("KB ingestion job already running kb=%s ds=%s; skipping", self._kb_id, self._ds_id)


class _NoExceptions:
    # Fallback so the except clause is well-typed even if a fake client lacks `.exceptions`
    # (tests use a fake KbSync, not this adapter, so this is only a defensive guard).
    class ConflictException(Exception):
        pass
