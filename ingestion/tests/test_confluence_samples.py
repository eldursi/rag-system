"""The dev Confluence samples (``sample-confluence/``) are what the real importer writes.

``scripts/gen_confluence_samples.py`` runs each hand-written page through ``read_page``, the adapter
and the engine. These tests fail when ``sample-confluence/corpus/`` drifts from that output, or when a
page loses the Confluence feature it exists to test."""
from __future__ import annotations

import json
import unittest

from tests.support.runs import ROOT, load_script

CORPUS = ROOT / "sample-confluence" / "corpus"


def _on_disk() -> dict[str, bytes]:
    return {str(p.relative_to(CORPUS)): p.read_bytes() for p in CORPUS.rglob("*") if p.is_file()}


class ConfluenceSamplesTest(unittest.TestCase):
    def test_the_checked_in_corpus_equals_the_importer_output(self):
        self.assertEqual(_on_disk(), load_script("gen_confluence_samples").generate())

    def test_each_page_keeps_the_confluence_feature_it_tests(self):
        markers = {
            "ENG/98001.html": ['rowspan="2"', 'class="confluenceTh"', 'data-macro-name="toc"', 'data-macro-name="status"'],
            "ENG/98002.html": ['class="syntaxhighlighter-pre"', "&gt; 0.005", "&amp;&amp;", 'class="expand-container'],
            "ENG/98003.html": ['class="confluence-embedded-image', "confluence-information-macro-information",
                               "confluence-information-macro-note"],
            "ENG/98004.html": ['data-macro-name="details"', "Getting issue details...", 'data-macro-name="excerpt"'],
            "ENG/98005.html": ["user-mention", 'class="inline-task-list"', "<time datetime=",
                               'data-macro-name="excerpt-include"'],
            "ENG/98006.html": ["confluence-information-macro-warning"],
            "OPS/99001.html": ['colspan="2"', "<br/>", "<ul><li>"],
            "OPS/99002.html": ["brush: sql", "&lt; 16 * 1024 * 1024", "Zoë Müller", "“"],
            "OPS/99003.html": ["We've encountered an issue exporting this macro", '<table class="aui"<thead>', "mailto:"],
            "OPS/99004.html": ['data-macro-name="children"', "R34"],
        }
        for key, wanted in markers.items():
            body = (CORPUS / key).read_text(encoding="utf-8")
            for marker in wanted:
                self.assertIn(marker, body, f"{key} lost {marker!r}")

    def test_only_the_deprecated_page_carries_the_deprecated_flag(self):
        flagged = {
            p.name for p in CORPUS.rglob("*.metadata.json")
            if json.loads(p.read_text())["metadataAttributes"]["deprecated"]["value"]["booleanValue"]
        }
        self.assertEqual(flagged, {"98006.html.metadata.json"})
