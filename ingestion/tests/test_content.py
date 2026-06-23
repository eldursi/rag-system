"""Content/SHA/front-matter unit tests — the I1 foundation."""
import unittest

from gitlab_export import content
from gitlab_export.models import Identifier, SourceDoc


class TestNormalizeAndSha(unittest.TestCase):
    def test_crlf_and_trailing_whitespace_do_not_change_sha(self):
        # I1: cosmetic-only differences must produce the SAME body SHA, or we'd re-embed needlessly.
        a = content.clean_markdown("# Title\r\nhello world  \r\n\r\n\r\n")
        b = content.clean_markdown("# Title\nhello world\n")
        self.assertEqual(content.content_sha(a), content.content_sha(b))

    def test_real_content_change_changes_sha(self):
        a = content.clean_markdown("hello")
        b = content.clean_markdown("hello!")
        self.assertNotEqual(content.content_sha(a), content.content_sha(b))

    def test_empty_body_normalizes_to_empty(self):
        self.assertEqual(content.normalize("\n\n  \n"), "")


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
        # Codex M6: CRLF endings must not hide the fence.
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
        self.assertEqual(content.content_sha(a), content.content_sha(b))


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


class TestKeysAndSidecar(unittest.TestCase):
    def test_s3_key_includes_repo_to_avoid_collisions(self):
        self.assertEqual(content.s3_key_for("team/repo", "docs/x.md"), "gitlab/team/repo/docs/x.md")
        self.assertEqual(content.sidecar_key("gitlab/a.md"), "gitlab/a.md.metadata.json")

    def test_sidecar_is_deterministic_typed_bytes(self):
        doc = SourceDoc("p.md", "r", "sha", "x", "http://u", "Title")
        self.assertEqual(content.build_sidecar(doc), content.build_sidecar(doc))
        # Typed metadataAttributes form required by the managed S3 connector (not a flat map).
        self.assertIn('"source":{"value":{"stringValue":"gitlab","type":"STRING"}}', content.build_sidecar(doc))


if __name__ == "__main__":
    unittest.main()
