"""The DynamoDB exact index for GitLab, the only source that supplies exact-lookup rows.

The table client comes in from the handler, so this module imports no boto3. The S3 store is
shared by every source and lives in ``common.aws_adapters``.
"""
from __future__ import annotations

from . import content
from .models import Identifier, SourceDoc

class DynamoExactIndex:
    """ExactIndex over the DynamoDB exact table. Item shape MUST match what DynamoExactLookup
    reads (src/implementations/dynamo/dynamo-exact-lookup.ts): partition key 'pk' = ``kind#value``,
    plus ``sourceUri`` / ``title`` (a hit is a ``related`` link, D-98; D-209 dropped the body).
    The engine hands each row's GitLab doc as origin."""

    def __init__(self, dynamo_table, partition_key: str = "pk") -> None:
        self._table = dynamo_table
        self._pk = partition_key

    def put_identifier(self, identifier: Identifier, document_key: str, doc: SourceDoc) -> None:
        # The row shape is pinned by tests/fixtures/exact_index_contract.json.
        self._table.put_item(
            Item={
                self._pk: identifier.key,
                "sk": document_key,
                "title": doc.title,
                "sourceUri": doc.url,
                "repo": doc.repo,
                "path": doc.path,
            }
        )

    def delete_identifier(self, identifier: Identifier, document_key: str) -> None:
        self._table.delete_item(Key={self._pk: identifier.key, "sk": document_key})
