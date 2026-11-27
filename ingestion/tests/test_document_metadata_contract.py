"""The Python half of ``contracts/document-metadata.contract.json`` (review #7).

Both exporters must write the metadata keys the TypeScript readers use, with the contract's typed
attribute type. The TypeScript half is ``tests/document-metadata-contract.test.ts``.
"""
from __future__ import annotations

import json
import pathlib
import unittest

from confluence_export import content as confluence_content
from confluence_export.models import ConfluencePage
from gitlab_export import content as gitlab_content
from gitlab_export.models import IDENTIFIER_KINDS, SourceDoc

CONTRACT = json.loads(
    (pathlib.Path(__file__).resolve().parents[2] / "contracts" / "document-metadata.contract.json").read_text("utf-8")
)


def attributes(metadata_json: str) -> dict:
    return json.loads(metadata_json)["metadataAttributes"]


GITLAB = attributes(gitlab_content.build_metadata(SourceDoc(
    "p.md", "group/repo", "sha", "---\nupdated: 2026-11-01\n---\nbody", "https://gitlab.example/p.md", "Title",
)))
CONFLUENCE = attributes(confluence_content.build_page_metadata(ConfluencePage(
    space="ENG", page_id="1", title="Page", version=3, url="https://wiki.example/pages/1", body_html="<p>x</p>",
    updated_at="2026-11-01T10:00:00.000Z",
)))


class DocumentMetadataContractTest(unittest.TestCase):
    def test_both_exporters_write_every_always_written_key(self) -> None:
        for name, written in (("gitlab", GITLAB), ("confluence", CONFLUENCE)):
            for key in CONTRACT["alwaysWritten"]:
                with self.subTest(source=name, key=key):
                    self.assertIn(key, written)

    def test_written_keys_have_the_contract_type(self) -> None:
        for name, written in (("gitlab", GITLAB), ("confluence", CONFLUENCE)):
            for key, kind in CONTRACT["keys"].items():
                if key in written:
                    with self.subTest(source=name, key=key):
                        self.assertEqual(written[key]["value"]["type"], kind)

    def test_both_exporters_write_modified_at_when_the_source_has_a_date(self) -> None:
        self.assertIn("modified_at", GITLAB)
        self.assertIn("modified_at", CONFLUENCE)

    def test_identifier_kinds_match(self) -> None:
        self.assertEqual(IDENTIFIER_KINDS, frozenset(CONTRACT["identifierKinds"]))


if __name__ == "__main__":
    unittest.main()
