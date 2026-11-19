"""The allowlist loader (D-121): the GitLab project list and the Confluence space list live in a
JSON file bundled in the deployment package, not in a Lambda env var (the env vars are capped at
4 KB in total). The loader is the trust boundary: a missing, empty or malformed file stops the
Lambda at cold start, so a bad file can never turn into "index everything" (ADR-0010)."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from common.allowlist import PACKAGE_ROOT, load_allowlist


class TestLoadAllowlist(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)

    def _write(self, text: str, name: str = "allowed-projects.json") -> None:
        (self.dir / name).write_text(text, encoding="utf-8")

    def test_returns_the_entries_in_file_order(self):
        self._write(json.dumps(["team/repo-b", "team/repo-a"]))
        self.assertEqual(load_allowlist("allowed-projects.json", base_dir=self.dir), ("team/repo-b", "team/repo-a"))

    def test_loads_960_entries_that_would_not_fit_in_an_env_var(self):
        entries = [f"group/subgroup/project-{i:04d}" for i in range(960)]
        self._write(json.dumps(entries))
        loaded = load_allowlist("allowed-projects.json", base_dir=self.dir)
        self.assertEqual(len(loaded), 960)
        self.assertGreater(len(",".join(loaded)), 4096)

    def test_strips_blanks_around_entries(self):
        self._write(json.dumps(["  team/repo-a  "]))
        self.assertEqual(load_allowlist("allowed-projects.json", base_dir=self.dir), ("team/repo-a",))

    def test_missing_file_fails_loudly(self):
        with self.assertRaisesRegex(RuntimeError, "allowed-projects.json.*missing"):
            load_allowlist("allowed-projects.json", base_dir=self.dir)

    def test_empty_list_fails_loudly(self):
        self._write("[]")
        with self.assertRaisesRegex(RuntimeError, "allowed-projects.json.*empty"):
            load_allowlist("allowed-projects.json", base_dir=self.dir)

    def test_empty_file_fails_loudly(self):
        self._write("")
        with self.assertRaisesRegex(RuntimeError, "allowed-projects.json.*not valid JSON"):
            load_allowlist("allowed-projects.json", base_dir=self.dir)

    def test_malformed_json_fails_loudly(self):
        self._write('["team/repo-a",')
        with self.assertRaisesRegex(RuntimeError, "allowed-projects.json.*not valid JSON"):
            load_allowlist("allowed-projects.json", base_dir=self.dir)

    def test_an_object_instead_of_a_list_fails_loudly(self):
        self._write('{"projects": ["team/repo-a"]}')
        with self.assertRaisesRegex(RuntimeError, "allowed-projects.json.*JSON array"):
            load_allowlist("allowed-projects.json", base_dir=self.dir)

    def test_a_non_string_entry_fails_loudly(self):
        self._write(json.dumps(["team/repo-a", 7]))
        with self.assertRaisesRegex(RuntimeError, "allowed-projects.json.*non-empty strings"):
            load_allowlist("allowed-projects.json", base_dir=self.dir)

    def test_a_blank_entry_fails_loudly(self):
        self._write(json.dumps(["team/repo-a", "  "]))
        with self.assertRaisesRegex(RuntimeError, "allowed-projects.json.*non-empty strings"):
            load_allowlist("allowed-projects.json", base_dir=self.dir)

    def test_default_directory_is_the_package_root(self):
        # In the Lambda package the file sits next to the `common` package (/var/task).
        self.assertEqual(PACKAGE_ROOT, Path(__file__).resolve().parents[1])


if __name__ == "__main__":
    unittest.main()
