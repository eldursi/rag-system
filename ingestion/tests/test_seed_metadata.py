"""The dev seed metadata files (``sample-corpus/**/*.md.metadata.json``) are what the real importer writes.

``scripts/gen_seed_metadata.py`` runs each sample page through ``GitLabHttpSource`` (fed GitLab-shaped
JSON replies instead of HTTP), the GitLab adapter and the engine. There is no second copy of the
metadata rules to drift. These tests fail when a committed metadata file differs from that output."""
from __future__ import annotations

import json
import unittest

from tests.support.runs import ROOT, load_script

CORPUS = ROOT / "sample-corpus"


def _on_disk() -> dict[str, bytes]:
    return {str(p.relative_to(CORPUS)): p.read_bytes() for p in CORPUS.rglob("*.metadata.json")}


class SeedMetadataTest(unittest.TestCase):
    def test_the_committed_metadata_files_equal_the_importer_output(self):
        self.assertEqual(_on_disk(), load_script("gen_seed_metadata").generate())

    def test_every_sample_page_has_a_metadata_file_with_a_date(self):
        # The seed demonstrates freshness: each page declares a front-matter date, so the real
        # builder writes `modified_at` (it never invents one).
        pages = {str(p.relative_to(CORPUS)) for p in CORPUS.rglob("*.md")}
        self.assertEqual({k.removesuffix(".metadata.json") for k in _on_disk()}, pages)
        for raw in _on_disk().values():
            self.assertIn("modified_at", json.loads(raw)["metadataAttributes"])

    def test_only_the_legacy_runbook_is_deprecated(self):
        flagged = {
            k for k, raw in _on_disk().items()
            if json.loads(raw)["metadataAttributes"]["deprecated"]["value"]["booleanValue"]
        }
        self.assertEqual(flagged, {"runbooks/incident-response-legacy.md.metadata.json"})
