"""Conditional storage of a single scope's checkpoint."""
from urllib.parse import quote, unquote


class CheckpointConflict(Exception):
    """Another worker changed the checkpoint."""


class ScopeCheckpointStore:
    def __init__(self, client, bucket: str, source: str) -> None:
        self._client = client
        self._bucket = bucket
        self._prefix = f"ingestion-state/{source}/scopes/"

    def _key(self, scope: str) -> str:
        return f"{self._prefix}{quote(scope, safe='')}.json"

    def read(self, scope: str) -> tuple[bytes | None, str | None]:
        try:
            response = self._client.get_object(Bucket=self._bucket, Key=self._key(scope))
        except self._client.exceptions.NoSuchKey:
            return None, None
        with response["Body"] as body:
            return body.read(), response["ETag"]

    def write(self, scope: str, body: bytes, etag: str | None) -> str:
        condition = {"IfMatch": etag} if etag is not None else {"IfNoneMatch": "*"}
        try:
            result = self._client.put_object(Bucket=self._bucket, Key=self._key(scope), Body=body, **condition)
        except Exception as error:
            if getattr(error, "response", {}).get("Error", {}).get("Code") in ("PreconditionFailed", "412"):
                raise CheckpointConflict(scope) from error
            raise
        return result["ETag"]

    def list_scopes(self):
        pages = self._client.get_paginator("list_objects_v2").paginate(Bucket=self._bucket, Prefix=self._prefix)
        for page in pages:
            for item in page.get("Contents", []):
                key = item["Key"]
                if not key.endswith(".json"):
                    raise ValueError(f"invalid scope checkpoint key: {key}")
                encoded = key[len(self._prefix):-5]
                scope = unquote(encoded)
                if not scope or self._key(scope) != key:
                    raise ValueError(f"invalid scope checkpoint key: {key}")
                yield scope

    def delete(self, scope: str, etag: str) -> None:
        try:
            self._client.delete_object(Bucket=self._bucket, Key=self._key(scope), IfMatch=etag)
        except Exception as error:
            if getattr(error, "response", {}).get("Error", {}).get("Code") in ("PreconditionFailed", "412"):
                raise CheckpointConflict(scope) from error
            raise
