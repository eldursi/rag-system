"""GitLab config (D-121): the project allowlist comes from the bundled allowed-projects.json, never
from an env var, and an unusable file is a cold-start error (ADR-0010: closed by default)."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from gitlab_export.config import Config

_ENV = {
    "S3_BUCKET": "bucket",
    "EXACT_TABLE_NAME": "exact",
    "KNOWLEDGE_BASE_ID": "kb-1",
    "DATA_SOURCE_ID": "ds-1",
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

    def test_the_old_env_var_is_ignored(self):
        (self.dir / "allowed-projects.json").write_text(json.dumps(["team/a"]), encoding="utf-8")
        cfg = Config.from_env(dict(_ENV, ALLOWED_PROJECTS="other/x"), bundle_dir=self.dir)
        self.assertEqual(cfg.allowed_projects, ("team/a",))

    def test_missing_file_is_a_cold_start_error_not_all_projects(self):
        with self.assertRaisesRegex(RuntimeError, "allowed-projects.json"):
            Config.from_env(dict(_ENV, ALLOWED_PROJECTS="team/a"), bundle_dir=self.dir)

    def test_empty_list_is_a_cold_start_error(self):
        (self.dir / "allowed-projects.json").write_text("[]", encoding="utf-8")
        with self.assertRaisesRegex(RuntimeError, "allowed-projects.json"):
            Config.from_env(_ENV, bundle_dir=self.dir)


if __name__ == "__main__":
    unittest.main()
