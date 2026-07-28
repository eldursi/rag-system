"""boto3 adapters for attachment extraction.

BdaTextExtractor calls STANDALONE Bedrock Data Automation: InvokeDataAutomationAsync → poll
GetDataAutomationStatus → read the standard output JSON from S3. Every shape here is
[VERIFY at the first live run] (ADR-0011): the request parameter names, the status values, the
job-metadata layout, and the standard-output text fields. The output parser is deliberately
TOLERANT (walks the JSON collecting known text-bearing fields) so minor shape drift degrades to
less text, not a crash - but a job that FAILS or times out raises, and the sync core fails soft
per attachment.
"""
from __future__ import annotations

import json
import time
import urllib.parse

from .content import ATTACHMENT_PREFIX
from .models import CapturedAttachment
from .ports import TerminalExtractionError

# Standard-output fields that carry human-readable text across BDA document/image outputs.
_TEXT_FIELDS = ("markdown", "summary", "text", "content")
_TERMINAL_SUCCESS = "Success"
# ClientError/ValidationError = OUR input can never work (unsupported media, bad request) -
# terminal, recorded in the manifest, never re-billed for the same version (Codex Medium #3).
# ServiceError = AWS-side - transient, retried next run.
_TERMINAL_INPUT_FAILURES = ("ClientError", "ValidationError")
_TRANSIENT_FAILURES = ("ServiceError",)


class S3AttachmentCatalog:
    """Reconstructs CapturedAttachments from the provenance sidecars the Confluence exporter
    wrote next to each raw binary. Raises on any listing/read failure (fail closed)."""

    def __init__(self, s3_client, bucket: str) -> None:
        self._s3 = s3_client
        self._bucket = bucket

    def list_captured(self) -> list[CapturedAttachment]:
        captured: list[CapturedAttachment] = []
        paginator = self._s3.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self._bucket, Prefix=ATTACHMENT_PREFIX):
            for obj in page.get("Contents", []):
                key = obj["Key"]
                if not key.endswith(".metadata.json"):
                    continue
                body = self._s3.get_object(Bucket=self._bucket, Key=key)["Body"].read()
                meta = json.loads(body.decode("utf-8"))
                captured.append(
                    CapturedAttachment(
                        key=key[: -len(".metadata.json")],
                        space=str(meta.get("space", "")),
                        page_id=str(meta.get("page_id", "")),
                        attachment_id=str(meta.get("attachment_id", "")),
                        filename=str(meta.get("filename", "attachment")),
                        media_type=str(meta.get("media_type", "")),
                        version=str(meta.get("version", "")),
                        page_url=str(meta.get("page_url", "")),
                        deprecated=bool(meta.get("deprecated", False)),  # inherited from the page (slice 5)
                    )
                )
        return captured


class BdaTextExtractor:
    def __init__(
        self,
        bda_runtime_client,
        s3_client,
        *,
        bucket: str,
        profile_arn: str,
        project_arn: str | None = None,
        poll_interval_seconds: float = 5.0,
        timeout_seconds: float = 240.0,
    ) -> None:
        if not profile_arn:
            raise ValueError("BDA profile ARN is required (read it from the console - never invented)")
        self._bda = bda_runtime_client
        self._s3 = s3_client
        self._bucket = bucket
        self._profile_arn = profile_arn
        self._project_arn = project_arn
        self._poll = poll_interval_seconds
        self._timeout = timeout_seconds

    def extract(self, attachment: CapturedAttachment) -> str:
        out_prefix = f"bda-output/{attachment.attachment_id}/v{attachment.version}/"
        kwargs = {
            "inputConfiguration": {"s3Uri": f"s3://{self._bucket}/{attachment.key}"},
            "outputConfiguration": {"s3Uri": f"s3://{self._bucket}/{out_prefix}"},
            "dataAutomationProfileArn": self._profile_arn,
        }
        if self._project_arn:
            kwargs["dataAutomationConfiguration"] = {"dataAutomationProjectArn": self._project_arn}
        invocation = self._bda.invoke_data_automation_async(**kwargs)
        arn = invocation["invocationArn"]

        deadline = time.monotonic() + self._timeout
        while True:
            status = self._bda.get_data_automation_status(invocationArn=arn)
            state = str(status.get("status", ""))
            if state == _TERMINAL_SUCCESS:
                output_uri = str(((status.get("outputConfiguration") or {}).get("s3Uri")) or "")
                return self._read_output(output_uri or f"s3://{self._bucket}/{out_prefix}job_metadata.json")
            if state in _TERMINAL_INPUT_FAILURES:
                raise TerminalExtractionError(
                    f"BDA rejected {attachment.key} ({state}): {status.get('errorMessage', '')} - "
                    "recorded; not retried until the attachment version changes"
                )
            if state in _TRANSIENT_FAILURES:
                raise RuntimeError(f"BDA service error for {attachment.key}: {status.get('errorMessage', '')}")
            if time.monotonic() > deadline:
                raise RuntimeError(f"BDA job timed out after {self._timeout}s for {attachment.key}")
            time.sleep(self._poll)

    # -- output parsing ---------------------------------------------------------------------
    def _read_output(self, metadata_uri: str) -> str:
        meta = self._read_json(metadata_uri)
        segments = 0
        texts: list[str] = []
        # job_metadata points at per-segment standard_output JSON files; read each and harvest
        # text-bearing fields. Tolerant walk - [VERIFY] the exact layout at the first live run.
        for output in meta.get("output_metadata", []) if isinstance(meta, dict) else []:
            for segment in output.get("segment_metadata", []):
                path = segment.get("standard_output_path")
                if isinstance(path, str) and path:
                    segments += 1
                    texts.append(_collect_text(self._read_json(path)))
        if segments == 0:
            # No standard-output documents found at all: OUR parser doesn't match the live
            # layout - a [VERIFY] shape gap, surfaced as transient so it retries after a fix.
            # (The old fallback that harvested the metadata doc itself is deliberately GONE -
            # operational metadata must never be indexed as evidence; Codex Low #5.)
            raise RuntimeError(f"BDA job_metadata at {metadata_uri} referenced no standard output - verify the layout")
        combined = "\n\n".join(t for t in texts if t).strip()
        if not combined:
            # The job succeeded and we parsed real output documents, but they carry no text:
            # a genuinely text-free attachment. Terminal - never re-billed for this version.
            raise TerminalExtractionError(f"BDA output at {metadata_uri} contained no extractable text")
        return combined

    def _read_json(self, s3_uri: str) -> dict:
        parsed = urllib.parse.urlparse(s3_uri)
        bucket, key = parsed.netloc, parsed.path.lstrip("/")
        body = self._s3.get_object(Bucket=bucket, Key=key)["Body"].read()
        return json.loads(body.decode("utf-8"))


def _collect_text(node, depth: int = 0) -> str:  # noqa: ANN001 - JSON walk
    """Deterministically harvest text-bearing string fields from a BDA output document."""
    if depth > 12:
        return ""
    parts: list[str] = []
    if isinstance(node, dict):
        for field in _TEXT_FIELDS:
            value = node.get(field)
            if isinstance(value, str) and value.strip():
                parts.append(value.strip())
        for key in sorted(node):
            if key in _TEXT_FIELDS:
                continue
            parts.append(_collect_text(node[key], depth + 1))
    elif isinstance(node, list):
        for item in node:
            parts.append(_collect_text(item, depth + 1))
    return "\n".join(p for p in parts if p)
