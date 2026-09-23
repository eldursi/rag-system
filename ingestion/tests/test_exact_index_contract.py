"""Cross-language exact-index contract: Python produces the Dynamo row TypeScript consumes."""
from __future__ import annotations

import json
from pathlib import Path
import unittest

from gitlab_export.aws_adapters import DynamoExactIndex
from gitlab_export.models import Identifier, SourceDoc


FIXTURE = Path(__file__).parent / "fixtures" / "exact_index_contract.json"


class RecordingTable:
    def __init__(self):
        self.item = None

    def put_item(self, *, Item):
        self.item = Item


class TestExactIndexContract(unittest.TestCase):
    def test_python_writer_produces_the_shared_answerable_evidence_row(self):
        fixture = json.loads(FIXTURE.read_text())
        raw = fixture["document"]
        doc = SourceDoc(
            path=raw["path"], repo=raw["repo"], commit_sha=raw["commit_sha"],
            content=raw["content"], url=raw["url"], title=raw["title"],
        )
        identifier = Identifier(**fixture["identifier"])
        table = RecordingTable()

        DynamoExactIndex(table).put_identifier(identifier, doc)

        self.assertEqual(table.item, fixture["exact_row"])
        self.assertIn("validates the cart", table.item["text"])
        self.assertNotEqual(table.item["text"], doc.title)
        self.assertEqual(table.item["exactEvidenceVersion"], 1)


if __name__ == "__main__":
    unittest.main()
