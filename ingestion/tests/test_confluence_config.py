"""Confluence config: a missing REQUIRED env var raises a clear RuntimeError instead of a bare
KeyError, and the space list comes from the bundled allowed-spaces.json. The loader's failure
cases (missing, empty, malformed file) are in test_allowlist.py."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from confluence_import.config import Config

_FULL_ENV = {
    "S3_BUCKET": "bucket",
    "CONFLUENCE_BASE_URL": "https://x.atlassian.net",
    "CONFLUENCE_SECRET_ARN": "arn:aws:secretsmanager:eu-west-1:1:secret:x",
}


class _BundleCase(unittest.TestCase):
    """The space list is a bundled file, so every test gets a bundle dir."""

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
        self.assertEqual(cfg.confluence_base_url, "https://x.atlassian.net")
        self.assertEqual(cfg.confluence_secret_arn, _FULL_ENV["CONFLUENCE_SECRET_ARN"])

    def test_missing_s3_bucket_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["S3_BUCKET"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: S3_BUCKET"):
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
