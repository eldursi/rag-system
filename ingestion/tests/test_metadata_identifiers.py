"""Ticket 39, code part: front-matter identifiers as a filterable list attribute in the metadata file.

The exact tier may later move from the DynamoDB table to a filtered Retrieve on this attribute. The
query path and the table stay as they are until the live test decides (owner, 2026-11-26).

Rules pinned here:
  * the attribute is ``identifiers``, type ``STRING_LIST``, and each element is ``Identifier.key``
    (``kind#value``): the same key the exact table uses, from the same parser (``parse_identifiers``);
  * a document without identifiers has no ``identifiers`` key: ``stringListValue`` needs 1 to 10 items
    (Bedrock API reference, ``MetadataAttributeValue``);
  * at most 10 identifiers, the first 10 in front-matter order;
  * the metadata budget (921 bytes, ``engine.METADATA_MAX_BYTES``) wins over identifiers: the builder
    drops identifiers from the end until the metadata file fits; it never quarantines a document because of
    them. A document over the budget with no identifiers is quarantined as before.
"""
from __future__ import annotations

import json
import pathlib
import re
import unittest

from common.engine import METADATA_MAX_BYTES, METADATA_MAX_KEYS, Document, PermanentDocumentError, check_metadata_cap
from common.metadata import typed_attributes
from gitlab_export.content import MAX_METADATA_IDENTIFIERS, build_metadata, parse_identifiers
from gitlab_export.models import SourceDoc

SHA = "a" * 40
# The realistic document of test_metadata_size_budget (717 bytes without identifiers).
REPO = "company/platform/core-services/identity/auth-platform"
PATH = ("documentation/operations/runbooks/incidents/authentication/"
        "token-audience-mismatch-auth-4031.md")
TITLE = "Token Audience Mismatch (AUTH-4031): Diagnosis, Mitigation and Escalation Runbook"


def doc(identifiers: str = "", *, repo: str = "g/r", path: str = "docs/a.md", title: str = "T") -> SourceDoc:
    front = "---\ntitle: " + title + "\ndate: 2026-09-24\n"
    if identifiers:
        front += f"identifiers: {identifiers}\n"
    content = front + "---\nbody"
    return SourceDoc(
        path=path, repo=repo, commit_sha=SHA, content=content,
        url=f"https://gitlab.example.com/{repo}/-/blob/{SHA}/{path}", title=title,
        # The production reader parses identifiers the same way (gitlab_client.fetch).
        identifiers=parse_identifiers(identifiers) if identifiers else (),
    )


def attrs(source: SourceDoc) -> dict:
    return json.loads(build_metadata(source))["metadataAttributes"]


def engine_doc(source: SourceDoc) -> Document:
    return Document(key="k", body="b", metadata_json=build_metadata(source), scope=source.repo, path=source.path)


class IdentifiersAttribute(unittest.TestCase):
    def test_declared_identifiers_become_a_string_list_of_exact_keys(self):
        source = doc("service-repo:payments/checkout-api, route:/api/payments, feature-flag:new_checkout_v2")
        self.assertEqual(attrs(source)["identifiers"], {"value": {
            "stringListValue": ["service-repo#payments/checkout-api", "route#/api/payments",
                                "feature-flag#new_checkout_v2"],
            "type": "STRING_LIST",
        }})
        # One source of truth: the elements are exactly the exact-table keys.
        self.assertEqual(attrs(source)["identifiers"]["value"]["stringListValue"],
                         [i.key for i in source.identifiers])

    def test_no_identifiers_means_no_key(self):
        self.assertNotIn("identifiers", attrs(doc()))

    def test_more_than_10_keeps_the_first_10_in_declared_order(self):
        declared = ", ".join(f"jira-key:ABC-{n}" for n in range(1, 13))
        source = doc(declared)
        self.assertEqual(len(source.identifiers), 12)  # the exact table still gets all 12
        self.assertEqual(MAX_METADATA_IDENTIFIERS, 10)
        self.assertEqual(attrs(source)["identifiers"]["value"]["stringListValue"],
                         [f"jira-key#ABC-{n}" for n in range(1, 11)])

    def test_the_attribute_costs_1_key(self):
        source = doc(", ".join(f"jira-key:ABC-{n}" for n in range(1, 11)))
        self.assertEqual(len(attrs(source)), len(attrs(doc())) + 1)
        self.assertLessEqual(len(attrs(source)), METADATA_MAX_KEYS)


class IdentifiersFitTheBudget(unittest.TestCase):
    def test_a_near_budget_document_drops_identifiers_from_the_end_and_is_not_quarantined(self):
        declared = ", ".join(f"service-repo:company/platform/core-services/svc-{n:02d}" for n in range(10))
        source = doc(declared, repo=REPO, path=PATH, title=TITLE)
        metadata_json = build_metadata(source)
        self.assertLessEqual(len(metadata_json.encode("utf-8")), METADATA_MAX_BYTES)
        kept = json.loads(metadata_json)["metadataAttributes"]["identifiers"]["value"]["stringListValue"]
        self.assertGreater(len(kept), 0)
        self.assertLess(len(kept), 10)
        self.assertEqual(kept, [i.key for i in source.identifiers[: len(kept)]])
        check_metadata_cap(engine_doc(source))  # does not raise

    def test_10_typical_identifiers_fit_a_typical_document(self):
        source = doc(", ".join(f"jira-key:PAY-{1000 + n}" for n in range(10)), path="docs/runbooks/a.md")
        self.assertEqual(len(attrs(source)["identifiers"]["value"]["stringListValue"]), 10)
        check_metadata_cap(engine_doc(source))

    def test_a_document_over_budget_without_identifiers_is_still_quarantined(self):
        source = doc("jira-key:ABC-1", title="T" * 900)
        self.assertNotIn("identifiers", attrs(source))
        with self.assertRaises(PermanentDocumentError):
            check_metadata_cap(engine_doc(source))


class TypedStringList(unittest.TestCase):
    def test_a_list_of_strings_is_typed_string_list(self):
        self.assertEqual(typed_attributes({"k": ["a", "b"]}),
                         {"k": {"value": {"type": "STRING_LIST", "stringListValue": ["a", "b"]}}})


class IdentifiersStayFilterable(unittest.TestCase):
    """One-way door (D-22): ``nonFilterableMetadataKeys`` replaces the index when it changes. The
    attribute is filterable only because it is NOT in that list (S3 Vectors: all metadata is
    filterable unless declared non-filterable at index creation)."""

    def test_identifiers_is_not_a_non_filterable_key(self):
        construct = (pathlib.Path(__file__).resolve().parents[2]
                     / "infra" / "constructs" / "s3-vectors-kb-construct.ts").read_text("utf-8")
        listed = re.search(r"const NON_FILTERABLE_METADATA_KEYS = \[(.*?)\];", construct, re.S)
        self.assertIsNotNone(listed)
        keys = re.findall(r"'([^']+)'", listed.group(1))
        self.assertEqual(keys, ["AMAZON_BEDROCK_TEXT", "AMAZON_BEDROCK_METADATA", "url", "title", "commit"])
        self.assertNotIn("identifiers", keys)


if __name__ == "__main__":
    unittest.main()
