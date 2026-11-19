"""Config fail-fast tests for the Confluence export (slice-cleanup Commit 5) - mirrors
gitlab_export's config discipline: a missing REQUIRED env var raises a clear RuntimeError instead
of a bare KeyError; genuinely optional vars fall back to their documented default."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from confluence_export.config import Config

_FULL_ENV = {
    "S3_BUCKET": "bucket",
    "KNOWLEDGE_BASE_ID": "kb-1",
    "DATA_SOURCE_ID": "ds-1",
    "CONFLUENCE_BASE_URL": "https://x.atlassian.net",
    "CONFLUENCE_SECRET_ARN": "arn:aws:secretsmanager:eu-west-1:1:secret:x",
}


class _BundleCase(unittest.TestCase):
    """D-121: the space list is the bundled allowed-spaces.json, so every test gets a bundle dir."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        self.write_spaces(["ENG"])

    def write_spaces(self, spaces):
        (self.dir / "allowed-spaces.json").write_text(json.dumps(spaces), encoding="utf-8")

    def load(self, env):
        return Config.from_env(env, bundle_dir=self.dir)


class TestConfluenceConfigRequired(_BundleCase):
    def test_full_env_loads(self):
        cfg = self.load(_FULL_ENV)
        self.assertEqual(cfg.s3_bucket, "bucket")
        self.assertEqual(cfg.knowledge_base_id, "kb-1")
        self.assertEqual(cfg.data_source_id, "ds-1")
        self.assertEqual(cfg.confluence_base_url, "https://x.atlassian.net")
        self.assertEqual(cfg.confluence_secret_arn, _FULL_ENV["CONFLUENCE_SECRET_ARN"])

    def test_missing_s3_bucket_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["S3_BUCKET"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: S3_BUCKET"):
            self.load(env)

    def test_missing_knowledge_base_id_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["KNOWLEDGE_BASE_ID"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: KNOWLEDGE_BASE_ID"):
            self.load(env)

    def test_missing_data_source_id_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["DATA_SOURCE_ID"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: DATA_SOURCE_ID"):
            self.load(env)

    def test_missing_confluence_base_url_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["CONFLUENCE_BASE_URL"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: CONFLUENCE_BASE_URL"):
            self.load(env)

    def test_missing_confluence_secret_arn_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["CONFLUENCE_SECRET_ARN"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: CONFLUENCE_SECRET_ARN"):
            self.load(env)


class TestConfluenceSpaces(_BundleCase):
    def test_spaces_come_from_the_bundled_file(self):
        self.write_spaces(["ENG", "DOCS", "OPS"])
        self.assertEqual(self.load(_FULL_ENV).spaces, ("ENG", "DOCS", "OPS"))

    def test_the_old_env_var_is_ignored(self):
        cfg = self.load(dict(_FULL_ENV, CONFLUENCE_SPACES="OTHER"))
        self.assertEqual(cfg.spaces, ("ENG",))

    def test_missing_file_is_a_cold_start_error(self):
        (self.dir / "allowed-spaces.json").unlink()
        with self.assertRaisesRegex(RuntimeError, "allowed-spaces.json"):
            self.load(dict(_FULL_ENV, CONFLUENCE_SPACES="ENG"))

    def test_empty_list_is_a_cold_start_error(self):
        self.write_spaces([])
        with self.assertRaisesRegex(RuntimeError, "allowed-spaces.json"):
            self.load(_FULL_ENV)


if __name__ == "__main__":
    unittest.main()
