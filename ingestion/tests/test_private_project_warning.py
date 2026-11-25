"""Finding M9: an allowlisted GitLab project with ``visibility`` = ``private`` is still exported, and
the adapter writes one ``RAG_INGEST_PROJECT_PRIVATE`` warning per run. It is a log line only, with no
alarm (owner, D-157). Nothing is skipped or Tombstoned."""
from __future__ import annotations

import json
import logging
import unittest

from gitlab_export import adapter, content
from tests.test_engine import Store
from tests.test_project_isolation import FakeGitLabApi, _resp, gitlab_run

PROJECT = "team/ok"
KEY = content.s3_key_for(PROJECT, "a.md")


class VisibleApi(FakeGitLabApi):
    """The project answer carries a ``visibility`` field, as GitLab's ``GET /projects/:id`` does."""

    def __init__(self, projects, visibility):
        super().__init__(projects)
        self.visibility = visibility

    def urlopen(self, req, timeout=None):
        if "/repository/" not in req.full_url:
            return _resp({"default_branch": "main", "web_url": "https://gitlab.example.com/x",
                          "visibility": self.visibility})
        return super().urlopen(req, timeout)


class TestPrivateProjectWarning(unittest.TestCase):
    def run_sync(self, visibility):
        store = Store()
        with self.assertLogs("gitlab_export.adapter", "DEBUG") as logs:
            gitlab_run(VisibleApi({PROJECT: {"a.md": b"# a"}}, visibility), store)
            logging.getLogger("gitlab_export.adapter").debug("sync done")  # assertLogs needs 1 record
        return store, [m for m in logs.output if adapter.PRIVATE_LOG_EVENT in m]

    def test_a_private_project_is_still_exported_and_warns_once(self):
        store, lines = self.run_sync("private")
        self.assertIn(KEY, store.objects)  # indexed exactly as before
        self.assertEqual(len(lines), 1)
        payload = json.loads(lines[0].split(adapter.PRIVATE_LOG_EVENT, 1)[1])
        self.assertEqual(payload, {"source": "gitlab", "scope": PROJECT, "visibility": "private"})

    def test_an_internal_or_public_project_emits_no_warning(self):
        for visibility in ("internal", "public"):
            with self.subTest(visibility):
                store, lines = self.run_sync(visibility)
                self.assertIn(KEY, store.objects)
                self.assertEqual(lines, [])


if __name__ == "__main__":
    unittest.main()
