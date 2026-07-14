"""boto3 adapter for the Confluence export's ObjectStore port. Bytes-capable (attachments are
binary), unlike gitlab_export's text-only S3ObjectStore. KB sync reuses gitlab_export's
live-proven BedrockKbSync unchanged."""
from __future__ import annotations

import mimetypes


class ConfluenceS3Store:
    def __init__(self, s3_client, bucket: str) -> None:
        self._s3 = s3_client
        self._bucket = bucket

    def get(self, key: str) -> bytes | None:
        try:
            resp = self._s3.get_object(Bucket=self._bucket, Key=key)
            return resp["Body"].read()
        except self._s3.exceptions.NoSuchKey:
            return None

    def put(self, key: str, body: bytes) -> None:
        content_type = mimetypes.guess_type(key)[0] or "application/octet-stream"
        if key.endswith(".md"):
            content_type = "text/markdown"
        elif key.endswith(".json"):
            content_type = "application/json"
        self._s3.put_object(Bucket=self._bucket, Key=key, Body=body, ContentType=content_type)

    def delete(self, key: str) -> None:
        # S3 DeleteObject is idempotent (deleting a missing key returns 204) — safe for re-runs.
        self._s3.delete_object(Bucket=self._bucket, Key=key)
