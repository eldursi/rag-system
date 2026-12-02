"""Every metadata file an importer writes fits the engine's metadata budget.

A Bedrock KB on S3 Vectors fails the WHOLE ingestion job when one vector's metadata is over 1 KB or
35 keys (D-25). The importer writes the file successfully, so the run looks complete; Bedrock
rejects it later and the source goes unreadable. The engine therefore holds back a document whose
metadata file is over ``METADATA_MAX_BYTES`` or ``METADATA_MAX_KEYS`` (``metadata.check_budget``).
These tests call the REAL builders with realistic and worst-case documents: none may need that
hold-back.
"""
from __future__ import annotations

import json
import pathlib
import unittest

from common.metadata import METADATA_MAX_BYTES, METADATA_MAX_KEYS
from confluence_import.content import build_page_metadata
from confluence_import.models import ConfluencePage
from gitlab_import.content import build_metadata
from gitlab_import.models import SourceDoc

SAMPLE_CORPORA = [pathlib.Path(__file__).resolve().parents[2] / d for d in ("sample-corpus", "sample-confluence")]
LONG_TITLE = "Token Audience Mismatch (AUTH-4031): Diagnosis, Mitigation and Escalation Runbook"


def gitlab(repo: str, path: str, title: str) -> str:
    sha = "a" * 40
    return build_metadata(SourceDoc(
        path=path, repo=repo, commit_sha=sha, content=f"---\ntitle: {title}\ndate: 2026-09-24\n---\nbody",
        url=f"https://gitlab.example.com/{repo}/-/blob/{sha}/{path}", title=title,
    ))


def confluence(space: str, page_id: str, title: str) -> str:
    return build_page_metadata(ConfluencePage(
        space=space, page_id=page_id, title=title, version=137,
        url=f"https://company.atlassian.net/wiki/spaces/{space}/pages/{page_id}/{title.replace(' ', '+')}",
        body_html="", updated_at="2026-09-01T10:00:00.000Z",
    ))


CASES = {
    "gitlab, smallest document": gitlab("a", "b.md", "c"),
    "gitlab, realistic document": gitlab(
        "company/platform/core-services/identity/auth-platform",
        "documentation/operations/runbooks/incidents/authentication/token-audience-mismatch-auth-4031.md",
        LONG_TITLE),
    "gitlab, deep path and long title": gitlab(
        "company/platform/core-services/identity/auth-platform",
        "documentation/operations/runbooks/incidents/authentication/severity-one/"
        "token-audience-mismatch-auth-4031-diagnosis-and-escalation.md",
        LONG_TITLE),
    "confluence, realistic page": confluence("ENGINEERING", "123456789", "Incident Response Runbook"),
    # The title is charged twice: on its own and inside the page URL.
    "confluence, long title and long space key": confluence(
        "PLATFORM-ENGINEERING", "987654321012",
        "Payments Platform Incident Response and Escalation Runbook for Tier One Services"),
}


def size_and_keys(metadata_json: str) -> tuple[int, int]:
    return len(metadata_json.encode("utf-8")), len(json.loads(metadata_json)["metadataAttributes"])


class MetadataFitsTheBudget(unittest.TestCase):
    def test_every_case_fits_the_engine_budget(self):
        for name, metadata_json in CASES.items():
            with self.subTest(name):
                size, keys = size_and_keys(metadata_json)
                self.assertLessEqual(size, METADATA_MAX_BYTES)
                self.assertLessEqual(keys, METADATA_MAX_KEYS)

    def test_every_committed_sample_metadata_file_fits_the_engine_budget(self):
        files = [f for root in SAMPLE_CORPORA for f in root.rglob("*.metadata.json")]
        self.assertTrue(files, "no sample metadata files found")
        for f in files:
            with self.subTest(f.name):
                size, keys = size_and_keys(f.read_text("utf-8"))
                self.assertLessEqual(size, METADATA_MAX_BYTES)
                self.assertLessEqual(keys, METADATA_MAX_KEYS)

    def test_gitlab_charges_the_path_once_inside_the_url(self):
        # repo and path are not their own attributes (D-44): url already holds both, so a deeper
        # path costs its length once, not twice.
        extra = "docs/runbooks/oncall/"
        short, _ = size_and_keys(gitlab("g/r", "a.md", "T"))
        deep, _ = size_and_keys(gitlab("g/r", f"{extra}a.md", "T"))
        self.assertEqual(deep - short, len(extra))
        attrs = json.loads(gitlab("g/r", "docs/a.md", "T"))["metadataAttributes"]
        self.assertNotIn("repo", attrs)
        self.assertNotIn("path", attrs)
