"""boto3-backed exact index for GitLab - the source that supplies exact-lookup rows.

Imported only by handler.py / live runs and the row-contract test (no boto3 import here). The S3
store and the KB trigger are shared by every source and live in ``common.aws_adapters``.
"""
from __future__ import annotations

from . import content
from .models import Identifier, SourceDoc

# Reader and writer intentionally share this persisted row contract. Increment only with a
# migration plan: unversioned title-only rows must never be mistaken for answerable evidence.
EXACT_EVIDENCE_VERSION = 1


class DynamoExactIndex:
    """ExactIndex over the DynamoDB exact table. Item shape MUST match what DynamoExactLookup
    reads (src/adapters/dynamo/dynamo-exact-lookup.ts): partition key 'pk' = ``kind#value``,
    plus ``text`` / ``sourceUri`` / ``title``. The engine hands each row's GitLab doc as origin."""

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
