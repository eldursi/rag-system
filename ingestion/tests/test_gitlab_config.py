"""GitLab config: the project allowlist comes from the bundled allowed-projects.json. The loader's
failure cases (missing, empty, malformed file) are in test_allowlist.py."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from gitlab_export.config import Config

_ENV = {
    "S3_BUCKET": "bucket",
    "EXACT_TABLE_NAME": "exact",
    "GITLAB_TOKEN_SECRET_ARN": "arn:aws:secretsmanager:eu-west-1:1:secret:x",
}


class TestGitlabConfigAllowlist(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)

    def test_projects_come_from_the_bundled_file(self):
        (self.dir / "allowed-projects.json").write_text(json.dumps(["team/a", "team/b"]), encoding="utf-8")
        cfg = Config.from_env(_ENV, bundle_dir=self.dir)
        self.assertEqual(cfg.allowed_projects, ("team/a", "team/b"))

    def test_a_missing_required_env_var_fails_fast(self):
        (self.dir / "allowed-projects.json").write_text(json.dumps(["team/a"]), encoding="utf-8")
        for name in _ENV:
            env = {k: v for k, v in _ENV.items() if k != name}
            with self.subTest(name), self.assertRaisesRegex(RuntimeError, f"missing required env var: {name}"):
                Config.from_env(env, bundle_dir=self.dir)
