"""Config fail-fast tests for the Confluence export (slice-cleanup Commit 5) - mirrors
gitlab_export's config discipline: a missing REQUIRED env var raises a clear RuntimeError instead
of a bare KeyError; genuinely optional vars fall back to their documented default."""
from __future__ import annotations

import unittest

from confluence_export.config import Config

_FULL_ENV = {
    "S3_BUCKET": "bucket",
    "KNOWLEDGE_BASE_ID": "kb-1",
    "DATA_SOURCE_ID": "ds-1",
    "CONFLUENCE_BASE_URL": "https://x.atlassian.net",
    "CONFLUENCE_SECRET_ARN": "arn:aws:secretsmanager:eu-west-1:1:secret:x",
}


class TestConfluenceConfigRequired(unittest.TestCase):
    def test_full_env_loads(self):
        cfg = Config.from_env(_FULL_ENV)
        self.assertEqual(cfg.s3_bucket, "bucket")
        self.assertEqual(cfg.knowledge_base_id, "kb-1")
        self.assertEqual(cfg.data_source_id, "ds-1")
        self.assertEqual(cfg.confluence_base_url, "https://x.atlassian.net")
        self.assertEqual(cfg.confluence_secret_arn, _FULL_ENV["CONFLUENCE_SECRET_ARN"])

    def test_missing_s3_bucket_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["S3_BUCKET"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: S3_BUCKET"):
            Config.from_env(env)

    def test_missing_knowledge_base_id_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["KNOWLEDGE_BASE_ID"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: KNOWLEDGE_BASE_ID"):
            Config.from_env(env)

    def test_missing_data_source_id_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["DATA_SOURCE_ID"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: DATA_SOURCE_ID"):
            Config.from_env(env)

    def test_missing_confluence_base_url_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["CONFLUENCE_BASE_URL"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: CONFLUENCE_BASE_URL"):
            Config.from_env(env)

    def test_missing_confluence_secret_arn_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["CONFLUENCE_SECRET_ARN"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: CONFLUENCE_SECRET_ARN"):
            Config.from_env(env)


class TestConfluenceConfigOptional(unittest.TestCase):
    def test_confluence_spaces_defaults_empty(self):
        cfg = Config.from_env(_FULL_ENV)
        self.assertEqual(cfg.spaces, ())
        self.assertFalse(cfg.capture_attachments)

    def test_capture_attachments_requires_explicit_true(self):
        cfg = Config.from_env(dict(_FULL_ENV, CAPTURE_ATTACHMENTS="true"))
        self.assertTrue(cfg.capture_attachments)

    def test_invalid_capture_attachments_value_fails_fast(self):
        with self.assertRaisesRegex(RuntimeError, "CAPTURE_ATTACHMENTS must be true or false"):
            Config.from_env(dict(_FULL_ENV, CAPTURE_ATTACHMENTS="yes"))

    def test_confluence_spaces_parses_csv(self):
        env = dict(_FULL_ENV, CONFLUENCE_SPACES="ENG, DOCS ,OPS")
        cfg = Config.from_env(env)
        self.assertEqual(cfg.spaces, ("ENG", "DOCS", "OPS"))

    def test_region_defaults_to_eu_west_1(self):
        cfg = Config.from_env(_FULL_ENV)
        self.assertEqual(cfg.region, "eu-west-1")

    def test_region_is_overridable(self):
        env = dict(_FULL_ENV, AWS_REGION="eu-central-1")
        self.assertEqual(Config.from_env(env).region, "eu-central-1")


if __name__ == "__main__":
    unittest.main()
