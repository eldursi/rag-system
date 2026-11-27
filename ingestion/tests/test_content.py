"""Content/SHA/front-matter unit tests - the I1 foundation."""
import unittest

from common.engine import content_sha, metadata_key
from common.metadata import parse_epoch, typed_attributes
from gitlab_export import content
from gitlab_export.models import Identifier, SourceDoc


class TestNormalizeAndSha(unittest.TestCase):
    def test_crlf_and_trailing_whitespace_do_not_change_sha(self):
        # I1: cosmetic-only differences must produce the SAME body SHA, or we'd re-embed needlessly.
        a = content.clean_markdown("# Title\r\nhello world  \r\n\r\n\r\n")
        b = content.clean_markdown("# Title\nhello world\n")
        self.assertEqual(content_sha(a), content_sha(b))

    def test_real_content_change_changes_sha(self):
        a = content.clean_markdown("hello")
        b = content.clean_markdown("hello!")
        self.assertNotEqual(content_sha(a), content_sha(b))

    def test_empty_body_normalizes_to_empty(self):
        self.assertEqual(content.normalize("\n\n  \n"), "")

    def test_exact_evidence_is_bounded_without_splitting_utf8(self):
        # The exact index is an answerable excerpt, bounded well below DynamoDB's item ceiling.
        doc = SourceDoc("p.md", "r", "sha", "é" * 40_000, "http://u", "Title")
        evidence = content.exact_evidence_text(doc)
        self.assertLessEqual(len(evidence.encode("utf-8")), content.MAX_EXACT_EVIDENCE_BYTES)
        self.assertTrue(evidence.endswith("[Exact evidence excerpt truncated]\n"))


class TestFrontMatter(unittest.TestCase):
    def test_parses_title_and_strips_block_from_body(self):
        md = "---\ntitle: Deploy Runbook\n---\n# Deploy\nsteps"
        meta, body = content.parse_front_matter(md)
        self.assertEqual(meta["title"], "Deploy Runbook")
        self.assertTrue(body.startswith("# Deploy"))
        self.assertNotIn("title:", body)

    def test_no_front_matter_returns_body_unchanged(self):
        meta, body = content.parse_front_matter("# Just a doc\ntext")
        self.assertEqual(meta, {})
        self.assertEqual(body, "# Just a doc\ntext")

    def test_unterminated_fence_is_treated_as_body(self):
        md = "---\ntitle: x\n# no closing fence"
        meta, body = content.parse_front_matter(md)
        self.assertEqual(meta, {})
        self.assertEqual(body, md)

    def test_crlf_front_matter_is_parsed(self):
        # CRLF endings must not hide the fence.
        meta, body = content.parse_front_matter("---\r\ntitle: X\r\n---\r\n# body")
        self.assertEqual(meta["title"], "X")
        self.assertEqual(body, "# body")

    def test_bom_front_matter_is_parsed(self):
        meta, _body = content.parse_front_matter("﻿---\ntitle: Y\n---\nbody")
        self.assertEqual(meta["title"], "Y")

    def test_horizontal_rule_in_body_is_not_a_false_fence(self):
        # A '---' line inside the body must not be mistaken for the closing fence (exact-line match).
        meta, body = content.parse_front_matter("---\ntitle: Z\n---\nintro\n---\nmore")
        self.assertEqual(meta["title"], "Z")
        self.assertIn("more", body)

    def test_front_matter_excluded_from_body_sha(self):
        # Title-only metadata change must NOT change the body SHA (it's not embedded content).
        a = content.clean_markdown("---\ntitle: A\n---\nbody")
        b = content.clean_markdown("---\ntitle: B\n---\nbody")
        self.assertEqual(content_sha(a), content_sha(b))


class TestIdentifiers(unittest.TestCase):
    def test_parses_known_kinds_and_drops_unknown(self):
        ids = content.parse_identifiers("service-repo:payments, route:/checkout, bogus:thing")
        self.assertEqual(
            ids,
            (Identifier("service-repo", "payments"), Identifier("route", "/checkout")),
        )

    def test_dedupes_preserving_order(self):
        ids = content.parse_identifiers("jira-key:ABC-1, jira-key:ABC-1, feature-flag:new")
        self.assertEqual(ids, (Identifier("jira-key", "ABC-1"), Identifier("feature-flag", "new")))


class TestKeysAndMetadata(unittest.TestCase):
    def test_s3_key_includes_repo_to_avoid_collisions(self):
        self.assertEqual(content.s3_key_for("team/repo", "docs/x.md"), "gitlab/team/repo/docs/x.md")
        self.assertEqual(metadata_key("gitlab/a.md"), "gitlab/a.md.metadata.json")

    def test_metadata_file_is_deterministic_typed_bytes(self):
        doc = SourceDoc("p.md", "r", "sha", "x", "http://u", "Title")
        self.assertEqual(content.build_metadata(doc), content.build_metadata(doc))
        # Typed metadataAttributes form required by the managed S3 connector (not a flat map).
        self.assertIn('"source":{"value":{"stringValue":"gitlab","type":"STRING"}}', content.build_metadata(doc))


if __name__ == "__main__":
    unittest.main()


class FreshnessMetadata(unittest.TestCase):
    """Freshness metadata in the metadata file: deprecated (always present) + modified_at (best-effort)."""

    def test_typed_attributes_maps_bool_number_string_and_drops_none(self):
        typed = typed_attributes(
            {"s": "x", "flag": True, "n": 123, "missing": None}
        )
        self.assertEqual(typed["s"], {"value": {"type": "STRING", "stringValue": "x"}})
        self.assertEqual(typed["flag"], {"value": {"type": "BOOLEAN", "booleanValue": True}})
        self.assertEqual(typed["n"], {"value": {"type": "NUMBER", "numberValue": 123}})
        self.assertNotIn("missing", typed)  # None is dropped, not serialized as null

    def test_parse_epoch_iso_bare_date_and_garbage(self):
        self.assertEqual(parse_epoch("2024-06-01T00:00:00Z"), 1717200000)
        self.assertEqual(parse_epoch("2024-06-01"), 1717200000)  # bare date = midnight UTC
        self.assertIsNone(parse_epoch("not-a-date"))

    def test_metadata_file_always_carries_deprecated_false(self):
        doc = SourceDoc("p.md", "r", "sha", "no front matter", "http://u", "Title")
        self.assertIn('"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}}', content.build_metadata(doc))

    def test_front_matter_deprecated_true_flows_into_metadata_file(self):
        doc = SourceDoc("p.md", "r", "sha", "---\ndeprecated: true\n---\nbody", "http://u", "Title")
        self.assertIn('"deprecated":{"value":{"booleanValue":true,"type":"BOOLEAN"}}', content.build_metadata(doc))

    def test_status_deprecated_also_marks_deprecated(self):
        doc = SourceDoc("p.md", "r", "sha", "---\nstatus: deprecated\n---\nbody", "http://u", "Title")
        self.assertIn('"booleanValue":true', content.build_metadata(doc))

    def test_front_matter_date_becomes_numeric_modified_at(self):
        doc = SourceDoc("p.md", "r", "sha", "---\nupdated: 2024-06-01\n---\nbody", "http://u", "Title")
        self.assertIn('"modified_at":{"value":{"numberValue":1717200000,"type":"NUMBER"}}', content.build_metadata(doc))

    def test_absent_date_omits_modified_at(self):
        doc = SourceDoc("p.md", "r", "sha", "no date here", "http://u", "Title")
        self.assertNotIn("modified_at", content.build_metadata(doc))
