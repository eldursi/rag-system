"""Spec 3.1 ``continuation``: a listing longer than 1 Lambda call finishes over several calls.

Without it, every call listed its project_or_space from the first page, so a tree or space that took longer than 1 call to
list could never finish, and a long ``Retry-After`` mid-listing threw the pages away. Now a paused listing is saved
(``engine.listing_key``) and resumes at its next page; a finished listing is reused by later calls of the same
project_or_space and deleted when the project_or_space is done. Each page is requested once. A paused listing marks nothing removed (F9).
"""
from __future__ import annotations

import json
import unittest
from types import SimpleNamespace

from common import engine
from common.retry import WaitRequired
from common.checkpoint_store import CheckpointConflict
from common.import_worker import TIME_MARGIN_MS, import_batch
from confluence_import.adapter import ConfluenceAdapter
from gitlab_import.adapter import GitLabAdapter
from gitlab_import.models import Diff
from tests.support.sources import PROJECT, FakeConfluence, FakeGitLabProject, confluence_page
from tests.support.stores import Store

PAGE = 2  # tree entries per page


class PagedGitLab(FakeGitLabProject):
    """The fake project's tree served in pages of ``PAGE``; ``wait_at`` answers 1 page with a long Retry-After."""

    def __init__(self, files, wait_at=None):
        super().__init__(files)
        self.pages: list[str] = []
        self.wait_at = wait_at

    def list_tree_page(self, project, head, page):
        if page == self.wait_at:
            self.wait_at = None
            raise WaitRequired(900)
        self.pages.append(page)
        files = list(self.list_tree(project, head))
        start = (int(page) - 1) * PAGE
        return tuple(files[start:start + PAGE]), str(int(page) + 1) if start + PAGE < len(files) else ""


class PagedConfluence(FakeConfluence):
    def __init__(self, pages):
        super().__init__(pages)
        self.cursors: list = []

    def list_space_page(self, space, space_id, url):
        self.cursors.append(url)
        whole = self.list_space(space, space_id)
        start = int(url or 0)
        return whole[start:start + PAGE], str(start + PAGE) if start + PAGE < len(whole) else None

    def deprecated_ids(self, space, space_id):
        return frozenset(p.page_id for p in self.list_space(space, space_id) if p.deprecated)


class Checkpoints:
    def __init__(self):
        self.objects = {}

    def read(self, project_or_space):
        return self.objects.get(project_or_space, (None, None))

    def write(self, project_or_space, body, etag):
        if self.objects.get(project_or_space, (None, None))[1] != etag:
            raise CheckpointConflict(project_or_space)
        tag = str(len(json.dumps(sorted(self.objects))) + len(body) + (int(etag or 0) + 1))
        self.objects[project_or_space] = (body, tag)
        return tag


class Lock:
    def holder(self, source):
        return {"lockOwner": "import#run", "lockExpiresAt": "2999-01-01T00:00:00Z"}


class Call:
    """1 Lambda call that reaches its time margin after ``checks`` margin checks."""

    def __init__(self, name, checks=1):
        self.aws_request_id, self.left = name, checks

    def get_remaining_time_in_millis(self):
        self.left -= 1
        return TIME_MARGIN_MS + 1 if self.left >= 0 else TIME_MARGIN_MS


def run_calls(adapter, store, checkpoints, source, project_or_space, checks=1, limit=40):
    statuses = []
    wiring = SimpleNamespace(adapter=adapter, store=store)
    for n in range(limit):
        out = import_batch({"source": source, "projectOrSpace": project_or_space, "owner": "import#run"}, Call(f"c{n}", checks),
                               source, wiring, Lock(), checkpoints)
        statuses.append(out["status"])
        if out["status"] in ("complete", "failed"):
            return statuses, out
    raise AssertionError(f"no final status after {limit} calls: {statuses}")


FILES = {f"doc-{i}.md": f"# {i}" for i in range(9)}  # 5 tree pages


class TestGitLabTreeContinuation(unittest.TestCase):
    def test_a_tree_longer_than_1_call_finishes_and_each_page_is_read_once(self):
        source, store, checkpoints = PagedGitLab(FILES), Store(), Checkpoints()
        statuses, out = run_calls(GitLabAdapter(source), store, checkpoints, "gitlab", PROJECT)
        self.assertEqual(statuses, ["more"] * 4 + ["complete"])  # 1 page per call, then the fetch
        self.assertEqual(out, {"status": "complete", "partial": False})
        self.assertEqual(source.pages, ["1", "2", "3", "4", "5"])
        self.assertEqual(sum(1 for k in store.objects if k.endswith(".md")), 9)
        self.assertNotIn(engine.listing_key(GitLabAdapter(source), PROJECT), store.objects)  # spent

    def test_a_long_retry_after_mid_listing_keeps_the_pages_read(self):
        source, store, checkpoints = PagedGitLab(FILES, wait_at="3"), Store(), Checkpoints()
        statuses, _ = run_calls(GitLabAdapter(source), store, checkpoints, "gitlab", PROJECT, checks=100)
        self.assertEqual(statuses, ["retry", "complete"])
        self.assertEqual(source.pages, ["1", "2", "3", "4", "5"])  # pages 1 and 2 are not read again

    def test_later_calls_of_the_scope_reuse_the_finished_listing(self):
        files = {f"doc-{i}.md": f"# {i}" for i in range(60)}  # 30 pages, 60 documents: 3 checkpoints
        source, store, checkpoints = PagedGitLab(files), Store(), Checkpoints()
        statuses, _ = run_calls(GitLabAdapter(source), store, checkpoints, "gitlab", PROJECT, checks=30)
        self.assertGreater(statuses.count("more"), 0)
        self.assertEqual(len(source.pages), 30)  # listed once, although several calls fetched

    def test_f9_a_paused_listing_marks_nothing_removed(self):
        source, store, checkpoints = PagedGitLab({**FILES, "gone.md": "# gone"}), Store(), Checkpoints()
        run_calls(GitLabAdapter(source), store, checkpoints, "gitlab", PROJECT, checks=100)
        gone = "gitlab/team/docs/gone.md"
        self.assertIn(gone, store.objects)
        source.push("s2", None, FILES)  # gone.md deleted at the source; the tree is walked again
        adapter = GitLabAdapter(source)
        wiring = SimpleNamespace(adapter=adapter, store=store)
        out = import_batch({"source": "gitlab", "projectOrSpace": PROJECT, "owner": "import#run"}, Call("p", 1),
                               "gitlab", wiring, Lock(), checkpoints)
        self.assertEqual(out["status"], "more")  # paused mid-listing
        self.assertIn(gone, store.objects)  # not marked removed while the listing is unfinished
        run_calls(adapter, store, checkpoints, "gitlab", PROJECT)
        self.assertNotIn(gone, store.objects)  # removed once the listing finished


class TestCompareLargerThan1Call(unittest.TestCase):
    def test_a_paused_compare_resumes_as_a_tree_walk_and_reads_each_changed_file_once(self):
        v1 = {f"doc-{i}.md": f"# {i}" for i in range(30)}
        source, store, checkpoints = PagedGitLab(v1), Store(), Checkpoints()
        run_calls(GitLabAdapter(source), store, checkpoints, "gitlab", PROJECT, checks=100)
        v2 = {path: text + " v2" for path, text in v1.items()}
        source.push("s2", tuple(Diff(path, path) for path in v2), v2)
        source.calls.clear()
        # 1 margin check per call: the 1st call fetches 25 of the 30 changed files and pauses.
        statuses, out = run_calls(GitLabAdapter(source), store, checkpoints, "gitlab", PROJECT, checks=1)
        self.assertEqual((statuses[0], statuses[-1], out), ("more", "complete", {"status": "complete", "partial": False}))
        reads = [c[1] for c in source.calls if isinstance(c, tuple) and c[0] == "read"]
        self.assertEqual(sorted(reads), sorted(v2))  # each changed file once: the walk skipped the saved ones
        self.assertEqual([c for c in source.calls if isinstance(c, tuple) and c[0] == "compare"], [("compare", "s1", "s2")])
        self.assertTrue(all(store.objects[f"gitlab/team/docs/{p}"].endswith(b"v2\n") for p in v2))


class TestConfluenceCursorContinuation(unittest.TestCase):
    def test_a_space_longer_than_1_call_resumes_at_its_cursor(self):
        pages = {"ENG": [confluence_page(i, "ENG") for i in range(1, 8)]}  # 4 pages of 2
        source, store, checkpoints = PagedConfluence(pages), Store(), Checkpoints()
        statuses, out = run_calls(ConfluenceAdapter(source), store, checkpoints, "confluence", "ENG")
        self.assertEqual(statuses, ["more"] * 3 + ["complete"])
        self.assertEqual(source.cursors, [None, "2", "4", "6"])  # each cursor once
        self.assertEqual(sum(1 for k in store.objects if k.endswith(".html")), 7)
        self.assertEqual(out, {"status": "complete", "partial": False})


if __name__ == "__main__":
    unittest.main()
