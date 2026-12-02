"""Confluence content: the stored HTML document around the rendered body, and the page metadata file."""
from __future__ import annotations

import unittest

from confluence_import import content
from tests.support.sources import confluence_page


class TestPageText(unittest.TestCase):
    def test_page_text_is_the_rendered_body_under_an_escaped_title_heading(self):
        # The export_view body is stored as-is; the title heading is added (the body has none).
        text = content.page_text(confluence_page(1, title="Deploy <prod> & roll back",
                                                 body="<table><tr><td>a</td></tr></table>"))
        self.assertEqual(
            text,
            "<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"><title>Deploy &lt;prod&gt; &amp; roll back</title></head>\n"
            "<body>\n<h1>Deploy &lt;prod&gt; &amp; roll back</h1>\n<table><tr><td>a</td></tr></table>\n</body></html>\n",
        )

    def test_a_body_that_already_starts_with_the_title_heading_gets_no_second_one(self):
        text = content.page_text(confluence_page(1, title="Runbook", body="<h1>Runbook</h1><p>Restart the pod.</p>"))
        self.assertEqual(text.count("<h1>"), 1)
        self.assertIn("<body>\n<h1>Runbook</h1><p>Restart the pod.</p>\n</body>", text)

    def test_the_key_is_the_space_and_page_id_as_html(self):
        self.assertEqual(content.page_key(confluence_page(7, space="OPS")), "confluence/OPS/7.html")


class TestPageFreshnessMetadata(unittest.TestCase):
    """The page metadata file carries deprecated (always) + modified_at (from the version's createdAt)."""

    def test_metadata_file_always_carries_deprecated_false(self):
        metadata_json = content.build_page_metadata(confluence_page(1))
        self.assertIn('"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}}', metadata_json)

    def test_deprecated_page_flows_into_metadata_file(self):
        metadata_json = content.build_page_metadata(confluence_page(1, deprecated=True))
        self.assertIn('"deprecated":{"value":{"booleanValue":true,"type":"BOOLEAN"}}', metadata_json)

    def test_version_time_becomes_numeric_modified_at(self):
        metadata_json = content.build_page_metadata(confluence_page(1, updated_at="2024-06-01T00:00:00.000Z"))
        self.assertIn('"modified_at":{"value":{"numberValue":1717200000,"type":"NUMBER"}}', metadata_json)
