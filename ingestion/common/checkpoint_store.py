"""Conditional storage of a single project_or_space's checkpoint."""
from urllib.parse import quote, unquote


class CheckpointConflict(Exception):
    """Another worker changed the checkpoint."""


class CheckpointStore:
    def __init__(self, client, bucket: str, source: str) -> None:
        self._client = client
        self._bucket = bucket
        self._prefix = f"ingestion-state/{source}/scopes/"

    def _key(self, project_or_space: str) -> str:
        return f"{self._prefix}{quote(project_or_space, safe='')}.json"

    def read(self, project_or_space: str) -> tuple[bytes | None, str | None]:
        try:
            response = self._client.get_object(Bucket=self._bucket, Key=self._key(project_or_space))
        except self._client.exceptions.NoSuchKey:
            return None, None
        with response["Body"] as body:
            return body.read(), response["ETag"]

    def write(self, project_or_space: str, body: bytes, etag: str | None) -> str:
        condition = {"IfMatch": etag} if etag is not None else {"IfNoneMatch": "*"}
        try:
            result = self._client.put_object(Bucket=self._bucket, Key=self._key(project_or_space), Body=body, **condition)
        except Exception as error:
            if getattr(error, "response", {}).get("Error", {}).get("Code") in ("PreconditionFailed", "412"):
                raise CheckpointConflict(project_or_space) from error
            raise
        return result["ETag"]

    def list_projects_or_spaces(self):
        pages = self._client.get_paginator("list_objects_v2").paginate(Bucket=self._bucket, Prefix=self._prefix)
        for page in pages:
            for item in page.get("Contents", []):
                key = item["Key"]
                if not key.endswith(".json"):
                    raise ValueError(f"invalid project_or_space checkpoint key: {key}")
                encoded = key[len(self._prefix):-5]
                project_or_space = unquote(encoded)
                if not project_or_space or self._key(project_or_space) != key:
                    raise ValueError(f"invalid project_or_space checkpoint key: {key}")
                yield project_or_space

    def delete(self, project_or_space: str, etag: str) -> None:
        try:
            self._client.delete_object(Bucket=self._bucket, Key=self._key(project_or_space), IfMatch=etag)
        except Exception as error:
            if getattr(error, "response", {}).get("Error", {}).get("Code") in ("PreconditionFailed", "412"):
                raise CheckpointConflict(project_or_space) from error
            raise
