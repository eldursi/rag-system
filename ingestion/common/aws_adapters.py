"""The engine's S3 store, shared by every source (D-50).

The boto3 client comes in from the handler, so this module imports no boto3 and tests can pass
a fake.
"""
from __future__ import annotations

from .engine import content_type_for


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
