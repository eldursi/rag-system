"""Change-only sync, driven through ``export_batch`` on the shared engine.

GitLab: the project's default branch and HEAD SHA are compared with the sync state. An unchanged
project costs 2 API calls. A moved HEAD is diffed with ``repository/compare?straight=true``; a
rename is judged on its old and new path separately. The tree is walked (and diffed by blob id)
when there is no stored SHA, the default branch changed, compare fails, ``compare_timeout`` is
true, or the compare lists more than ``COMPARE_MAX_PATHS`` paths. The new SHA is stored only when
every changed document was written or quarantined.

Confluence: each space's current pages are listed without bodies (REST v2). A page is fetched only
when its version, space, parent or title changed; a move between configured spaces re-keys its
object; a page id missing from every configured space is Tombstoned.
"""
from __future__ import annotations

import unittest
import urllib.parse
from unittest import mock

from common.engine import SourceUnavailable, SyncState
from confluence_export.adapter import ConfluenceAdapter
from confluence_export.confluence_client import ConfluenceHttpSource
from gitlab_export import content
from gitlab_export.adapter import COMPARE_MAX_PATHS, GITLAB_DIFF_FILES_LIMIT, GitLabAdapter
from gitlab_export.models import Diff
from tests.support.http_fakes import no_wait_retry, resp
from tests.support.runs import export_all
from tests.support.sources import (
    PROJECT, FakeConfluence, FakeGitLabProject, GitLabApi, blob, confluence_page as page,
    confluence_page_key as page_key, gitlab_http_source, serving,
)
from tests.support.stores import Exact, Store, stored_state


def key(path: str) -> str:
    return content.s3_key_for(PROJECT, path)


def changed(path):
    return Diff(path, path)


def deleted(path):
    return Diff(path, path, deleted_file=True)


def renamed(old, new):
    return Diff(old, new, renamed_file=True)


def sync(source, store):
    return export_all(GitLabAdapter(source), store, Exact())


def cursor(store):
    return stored_state(store, GitLabAdapter(None)).cursors[content.s3_key_for(PROJECT, "")]


class TestGitLabChangeOnly(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        self.gitlab = FakeGitLabProject({"a.md": "# a", "b.md": "# b", "c.md": "# c"})
        sync(self.gitlab, self.store)  # first run: no stored SHA, so the tree is walked
        self.gitlab.calls.clear()

    def test_the_first_run_walks_the_tree_and_stores_the_branch_and_sha(self):
        self.assertEqual(cursor(self.store), {"defaultBranch": "main", "sha": "s1"})
        self.assertIn(key("a.md"), self.store.objects)

    def test_an_unchanged_project_reads_only_its_head(self):
        self.store.puts.clear()
        result = sync(self.gitlab, self.store)
        self.assertEqual(self.gitlab.calls, ["head"])  # no compare, no tree, no download
        self.assertEqual((self.store.puts, self.store.deletes), ([], []))  # not even the state
        self.assertTrue(result.export_complete)

    def test_a_push_that_edits_deletes_and_renames_fetches_2_files_and_tombstones_2(self):
        self.gitlab.push("s2", (changed("a.md"), deleted("b.md"), renamed("c.md", "d.md")),
                         {"a.md": "# a v2", "d.md": "# c"})
        result = sync(self.gitlab, self.store)
        self.assertIn(("compare", "s1", "s2"), self.gitlab.calls)
        self.assertNotIn("tree", self.gitlab.calls)
        self.assertEqual(sorted(self.gitlab.reads), ["a.md", "d.md"])
        self.assertEqual(result.tombstoned, 2)
        self.assertEqual(sorted(k for k in self.store.objects if k.endswith(".md")),
                         [key("a.md"), key("d.md")])
        self.assertEqual(self.store.objects[key("a.md")], b"# a v2\n")
        self.assertEqual(cursor(self.store)["sha"], "s2")

    def test_a_renamed_default_branch_walks_the_tree(self):
        self.gitlab.branch, self.gitlab.sha = "trunk", "s2"
        self.gitlab.diffs = ()  # would report nothing; it must not be asked
        sync(self.gitlab, self.store)
        self.assertIn("tree", self.gitlab.calls)
        self.assertFalse(any(isinstance(c, tuple) and c[0] == "compare" for c in self.gitlab.calls))
        self.assertEqual(cursor(self.store), {"defaultBranch": "trunk", "sha": "s2"})

    def test_a_failed_compare_walks_the_tree_and_fetches_only_changed_blobs(self):
        self.gitlab.push("s2", None, {"a.md": "# a v2", "b.md": "# b"})  # c.md deleted
        result = sync(self.gitlab, self.store)
        self.assertIn("tree", self.gitlab.calls)
        self.assertEqual(self.gitlab.reads, ["a.md"])  # b.md's blob is unchanged
        self.assertEqual(result.tombstoned, 1)
        self.assertNotIn(key("c.md"), self.store.objects)

    def test_a_missing_stored_sha_walks_the_tree(self):
        self.gitlab.diffs = ()
        sync(self.gitlab, Store())
        self.assertIn("tree", self.gitlab.calls)
        self.assertEqual(sorted(self.gitlab.reads), ["a.md", "b.md", "c.md"])

    def test_an_unread_file_keeps_the_old_sha_so_the_next_run_retries(self):
        self.gitlab.push("s2", (changed("a.md"),), {"a.md": "# a v2", "b.md": "# b", "c.md": "# c"})
        self.gitlab.unreadable = {"a.md"}
        result = sync(self.gitlab, self.store)
        self.assertFalse(result.export_complete)
        self.assertEqual(cursor(self.store)["sha"], "s1")
        self.assertEqual(self.store.objects[key("a.md")], b"# a\n")  # kept
        self.gitlab.unreadable = set()
        self.gitlab.push("s3", (changed("a.md"),), {"a.md": "# a v2", "b.md": "# b", "c.md": "# c"})
        sync(self.gitlab, self.store)
        self.assertIn(("compare", "s1", "s3"), self.gitlab.calls)
        self.assertEqual(self.store.objects[key("a.md")], b"# a v2\n")
        self.assertEqual(cursor(self.store)["sha"], "s3")

    def test_a_quarantined_file_advances_the_sha_and_stays_quarantined_while_untouched(self):
        self.gitlab.push("s2", (changed("bad.md"),), {**self.gitlab.files, "bad.md": b"\xff"})
        result = sync(self.gitlab, self.store)
        self.assertEqual((result.quarantined, result.export_complete), (1, True))
        self.assertEqual(cursor(self.store)["sha"], "s2")
        quarantined = stored_state(self.store, GitLabAdapter(None)).quarantined
        self.assertEqual(quarantined[key("bad.md")].version, blob(b"\xff"))
        self.gitlab.calls.clear()
        self.gitlab.push("s3", (changed("a.md"),), {**self.gitlab.files, "a.md": "# a v2"})
        result = sync(self.gitlab, self.store)
        self.assertEqual(self.gitlab.reads, ["a.md"])
        self.assertEqual(result.quarantined, 1)
        # A later walk skips it too: its blob id is unchanged.
        self.gitlab.calls.clear()
        self.gitlab.push("s4", None, self.gitlab.files)
        sync(self.gitlab, self.store)
        self.assertEqual(self.gitlab.reads, [])


class TestCompareSizeCap(unittest.TestCase):
    """A compare reports paths without blob ids, so a scope resumed after a timeout would fetch the
    same paths again forever. Over the cap, the adapter walks the tree instead (blob ids)."""

    def _list(self, changed_paths):
        gitlab = FakeGitLabProject({"f0.md": "# f0"})
        gitlab.push("s2", tuple(changed(f"f{i}.md") for i in range(changed_paths)), gitlab.files)
        prior = SyncState(cursors={content.s3_key_for(PROJECT, ""): {"defaultBranch": "main", "sha": "s1"}})
        return GitLabAdapter(gitlab).list_changes(prior), gitlab

    def test_a_compare_at_the_cap_is_used(self):
        changes, gitlab = self._list(COMPARE_MAX_PATHS)
        self.assertNotIn("tree", gitlab.calls)
        self.assertEqual(len(changes.refs), COMPARE_MAX_PATHS)

    def test_a_compare_over_the_cap_walks_the_tree(self):
        changes, gitlab = self._list(COMPARE_MAX_PATHS + 1)
        self.assertIn("tree", gitlab.calls)
        self.assertEqual(list(changes.refs), [key("f0.md")])

    def test_the_cap_stays_below_the_gitlab_diff_file_limit(self):
        # Over the GitLab limit, a cut compare list could hide a deletion.
        self.assertLess(COMPARE_MAX_PATHS, GITLAB_DIFF_FILES_LIMIT)


class TestGitLabScope(unittest.TestCase):
    """Only ``.md`` files under the allowed prefixes; a rename is judged on each path separately."""

    def setUp(self):
        self.store = Store()
        self.gitlab = FakeGitLabProject({"docs/a.md": "# a", "src/s.md": "# s", "docs/img.png": "png"},
                                        prefixes=("docs",))
        sync(self.gitlab, self.store)
        self.gitlab.calls.clear()

    def push(self, diffs, files):
        self.gitlab.push("s2", diffs, files)
        return sync(self.gitlab, self.store)

    def test_non_md_changes_and_paths_outside_the_prefixes_fetch_nothing(self):
        result = self.push(
            (changed("docs/img.png"), changed("src/s.md"), changed("docs-private/x.md"), changed("docs/notes.txt")),
            {"docs/a.md": "# a", "src/s.md": "# s v2", "docs/img.png": "png2", "docs-private/x.md": "# x",
             "docs/notes.txt": "n"},
        )
        self.assertEqual(self.gitlab.reads, [])
        self.assertEqual(result.tombstoned, 0)
        self.assertEqual(cursor(self.store)["sha"], "s2")

    def test_a_rename_into_a_prefix_fetches_the_new_path(self):
        result = self.push((renamed("src/s.md", "docs/s.md"),), {"docs/a.md": "# a", "docs/s.md": "# s"})
        self.assertEqual(self.gitlab.reads, ["docs/s.md"])
        self.assertEqual(result.tombstoned, 0)
        self.assertIn(key("docs/s.md"), self.store.objects)

    def test_a_rename_out_of_a_prefix_tombstones_the_old_path(self):
        result = self.push((renamed("docs/a.md", "src/a.md"),), {"src/a.md": "# a", "src/s.md": "# s"})
        self.assertEqual(self.gitlab.reads, [])
        self.assertEqual(result.tombstoned, 1)
        self.assertNotIn(key("docs/a.md"), self.store.objects)

    def test_a_rename_inside_a_prefix_tombstones_the_old_path_and_fetches_the_new(self):
        result = self.push((renamed("docs/a.md", "docs/b.md"),), {"docs/b.md": "# a"})
        self.assertEqual(self.gitlab.reads, ["docs/b.md"])
        self.assertEqual(result.tombstoned, 1)
        self.assertNotIn(key("docs/a.md"), self.store.objects)
        self.assertIn(key("docs/b.md"), self.store.objects)

    def test_a_rename_to_a_non_md_name_tombstones_the_document(self):
        result = self.push((renamed("docs/a.md", "docs/a.txt"),), {"docs/a.txt": "# a"})
        self.assertEqual((self.gitlab.reads, result.tombstoned), ([], 1))


# --- The HTTP client: request shapes and the fallback triggers -------------------------------------
def diff_entry(path):
    return {"old_path": path, "new_path": path, "new_file": False, "renamed_file": False, "deleted_file": False}


class TestGitLabClient(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        self.api = GitLabApi({PROJECT: {"a.md": "# a", "b.md": "# b"}}, branch="release/1.0", sha="s1")
        self.http_sync()
        self.api.urls.clear()

    def http_sync(self):
        with serving(self.api):
            return sync(gitlab_http_source(self.api), self.store)

    def test_an_unchanged_project_costs_exactly_2_api_calls_and_no_download(self):
        self.http_sync()
        self.assertEqual(self.api.kinds(), ["project", "branches"])
        # The branch name is URL-encoded as one path segment.
        self.assertTrue(self.api.urls[1].endswith(
            f"/projects/{urllib.parse.quote(PROJECT, safe='')}/repository/branches/release%2F1.0"))

    def test_compare_is_asked_from_the_stored_sha_to_head_with_straight_true(self):
        self.api.sha = "s2"
        self.api.projects[PROJECT]["a.md"] = "# a v2"
        self.api.compare = {"diffs": [diff_entry("a.md")], "compare_timeout": False}
        self.http_sync()
        compare = next(u for u in self.api.urls if "/repository/compare" in u)
        self.assertEqual(urllib.parse.parse_qs(urllib.parse.urlparse(compare).query),
                         {"from": ["s1"], "to": ["s2"], "straight": ["true"]})
        self.assertEqual(self.api.kinds(), ["project", "branches", "compare", "files"])
        self.assertIn("ref=s2", next(u for u in self.api.urls if "/repository/files/" in u))  # read at HEAD
        self.assertEqual(self.store.objects[key("a.md")], b"# a v2\n")

    def test_a_404_compare_walks_the_tree(self):
        self.api.sha = "s2"
        self.api.compare = 404
        self.http_sync()
        self.assertEqual(self.api.kinds(), ["project", "branches", "compare", "tree"])  # blobs unchanged

    def test_compare_timeout_walks_the_tree(self):
        self.api.sha = "s2"
        self.api.projects[PROJECT]["b.md"] = "# b v2"
        self.api.compare = {"diffs": [], "compare_timeout": True}  # the diffs may be incomplete
        self.http_sync()
        self.assertEqual(self.api.kinds(), ["project", "branches", "compare", "tree", "files"])
        self.assertEqual(self.store.objects[key("b.md")], b"# b v2\n")

    def test_a_compare_at_the_gitlab_diff_file_limit_without_the_flag_walks_the_tree(self):
        # GitLab may cut the diffs list at its file limit; a deleted file past the cut would stay indexed.
        self.api.sha = "s2"
        del self.api.projects[PROJECT]["b.md"]  # b.md is deleted; the cut list does not show it
        diffs = [diff_entry(f"n{i}.txt") for i in range(GITLAB_DIFF_FILES_LIMIT)]
        self.api.compare = {"diffs": diffs, "compare_timeout": False}
        self.http_sync()
        self.assertEqual(self.api.kinds(), ["project", "branches", "compare", "tree"])
        self.assertNotIn(key("b.md"), self.store.objects)


# --- Confluence ----------------------------------------------------------------------------------
def confluence_sync(source, store):
    return export_all(ConfluenceAdapter(source), store, None)


class TestConfluenceChangeOnly(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        self.source = FakeConfluence({"ENG": [page(i) for i in "12345"], "OPS": []})
        confluence_sync(self.source, self.store)
        self.source.reads.clear()

    def test_only_pages_with_a_higher_version_or_a_changed_parent_or_title_are_fetched(self):
        self.source.pages = {"ENG": [page("1", version=2), page("2", parent="p9"), page("3", title="New"),
                                     page("4"), page("5")]}
        result = confluence_sync(self.source, self.store)
        self.assertEqual(self.source.reads, ["1", "2", "3"])
        self.assertEqual(result.tombstoned, 0)

    def test_an_unchanged_space_fetches_nothing_and_rewrites_nothing(self):
        self.store.puts.clear()
        confluence_sync(self.source, self.store)
        self.assertEqual((self.source.reads, self.store.puts), ([], []))

    def test_a_new_version_with_the_same_body_rewrites_only_the_metadata_file(self):
        # The page was labelled deprecated with no body edit: the body bytes are unchanged, so
        # it is not re-embedded, but the metadata file carries the new flag.
        self.store.puts.clear()
        self.source.pages["ENG"][0] = page("1", version=2, body="<p>1 v1</p>", deprecated=True)
        result = confluence_sync(self.source, self.store)
        self.assertNotIn(page_key("ENG", "1"), self.store.puts)
        self.assertIn(page_key("ENG", "1") + ".metadata.json", self.store.puts)
        self.assertIn(b'"booleanValue":true', self.store.objects[page_key("ENG", "1") + ".metadata.json"])
        self.assertEqual(result.written, 0)

    def test_a_page_moved_between_configured_spaces_ends_up_under_its_new_key_only(self):
        self.source.pages = {"ENG": [page(i) for i in "1234"], "OPS": [page("5", space="OPS")]}
        result = confluence_sync(self.source, self.store)
        self.assertEqual(self.source.reads, ["5"])
        self.assertEqual(result.tombstoned, 1)
        self.assertIn(page_key("OPS", "5"), self.store.objects)
        self.assertNotIn(page_key("ENG", "5"), self.store.objects)
        self.assertNotIn(page_key("ENG", "5") + ".metadata.json", self.store.objects)

    def test_a_page_id_missing_from_every_configured_space_is_tombstoned(self):
        self.source.pages = {"ENG": [page(i) for i in "1234"]}
        result = confluence_sync(self.source, self.store)
        self.assertEqual((self.source.reads, result.tombstoned), ([], 1))
        self.assertNotIn(page_key("ENG", "5"), self.store.objects)
        self.assertNotIn(page_key("ENG", "5") + ".metadata.json", self.store.objects)

    def test_every_space_failing_fails_closed_and_deletes_nothing(self):
        self.source.failing = {"ENG", "OPS"}
        with self.assertRaises(SourceUnavailable):
            confluence_sync(self.source, self.store)
        self.assertIn(page_key("ENG", "1"), self.store.objects)
        self.assertEqual(self.store.deletes, [])

    def test_the_space_id_is_resolved_once_and_kept_in_the_sync_state(self):
        self.assertEqual(sorted(self.source.id_lookups), ["ENG", "OPS"])
        confluence_sync(self.source, self.store)
        self.assertEqual(sorted(self.source.id_lookups), ["ENG", "OPS"])
        stored = stored_state(self.store, ConfluenceAdapter(None))
        self.assertEqual(stored.cursors["confluence/ENG/"], {"spaceId": "id-ENG"})

    def test_the_sync_state_keeps_version_parent_and_title_per_page(self):
        entry = stored_state(self.store, ConfluenceAdapter(None)).entries[page_key("ENG", "1")]
        self.assertEqual((entry.version, entry.parent, entry.label), ("1", "p0", "Page 1"))


class ConfluenceApi:
    """Answers the 5 v2 requests and records every URL."""

    def __init__(self):
        self.urls: list[str] = []

    def urlopen(self, req, timeout=None):  # noqa: ARG002
        url = req.full_url
        self.urls.append(url)
        path = urllib.parse.urlparse(url).path
        if path.endswith("/api/v2/spaces"):
            return resp({"results": [{"id": "99", "key": "ENG"}]})
        if path.endswith("/api/v2/spaces/99/content/labels"):  # the space's labels
            return resp({"results": [{"id": "7", "name": "deprecated", "prefix": "global"},
                                     {"id": "8", "name": "howto", "prefix": "global"}]})
        if path.endswith("/api/v2/labels/7/pages"):  # the space's pages with that label
            return resp({"results": [{"id": "41", "title": "A", "spaceId": "99", "version": {"number": 3}}]})
        if path.endswith("/api/v2/spaces/99/pages"):
            query = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            if "cursor" not in query:
                link = '</wiki/api/v2/spaces/99/pages?cursor=c2&status=current&limit=250>; rel="next"'
                return resp({"results": [{"id": "41", "title": "A", "parentId": "1", "spaceId": "99",
                                          "version": {"number": 3}}]}, {"Link": link})
            return resp({"results": [{"id": "42", "title": "B", "parentId": None, "spaceId": "99",
                                      "version": {"number": 1}}]})
        page_id = path.rsplit("/", 1)[1]
        return resp({"id": page_id, "title": "T", "parentId": "1", "spaceId": "99",
                     "version": {"number": 3, "createdAt": "2026-11-01T00:00:00.000Z"},
                     "body": {"export_view": {"value": "<p>hi</p>", "representation": "export_view"}},
                     "labels": {"results": [{"name": "deprecated"}]},
                     "_links": {"webui": f"/spaces/ENG/pages/{page_id}/T", "base": "https://acme.atlassian.net/wiki"}})


class TestConfluenceClient(unittest.TestCase):
    def _run(self, base_url):
        api = ConfluenceApi()
        source = ConfluenceHttpSource(base_url=base_url, email="e", api_token="t", spaces=["ENG"],
                                      retry=no_wait_retry())
        store = Store()
        with mock.patch("confluence_export.confluence_client.urllib.request.urlopen", api.urlopen):
            confluence_sync(source, store)
        return api.urls, store

    def test_both_base_url_forms_build_correct_request_urls(self):
        for base, api_root in (
            ("https://acme.atlassian.net", "https://acme.atlassian.net/wiki/api/v2"),
            ("https://acme.atlassian.net/wiki/", "https://acme.atlassian.net/wiki/api/v2"),
            ("https://api.atlassian.com/ex/confluence/c0ffee-1d", "https://api.atlassian.com/ex/confluence/c0ffee-1d/wiki/api/v2"),
        ):
            with self.subTest(base=base):
                urls, _store = self._run(base)
                self.assertEqual(urls, [
                    f"{api_root}/spaces?keys=ENG",
                    f"{api_root}/spaces/99/pages?status=current&limit=250",
                    f"{api_root}/spaces/99/pages?cursor=c2&status=current&limit=250",  # the Link header cursor
                    f"{api_root}/spaces/99/content/labels?limit=250",  # label-only changes
                    f"{api_root}/labels/7/pages?space-id=99&limit=250",
                    f"{api_root}/pages/41?body-format=export_view&include-labels=true",
                    f"{api_root}/pages/42?body-format=export_view&include-labels=true",
                ])

    def test_the_listing_reports_the_pages_labelled_deprecated(self):
        _urls, store = self._run("https://acme.atlassian.net")
        stored = stored_state(store, ConfluenceAdapter(None))
        self.assertEqual(stored.cursors["confluence/ENG/"], {"spaceId": "99", "deprecated": "41"})

    def test_a_fetched_page_carries_its_site_url_version_time_and_deprecated_label(self):
        _urls, store = self._run("https://api.atlassian.com/ex/confluence/c0ffee-1d")
        metadata_json = store.objects[page_key("ENG", "41") + ".metadata.json"]
        self.assertIn(b"https://acme.atlassian.net/wiki/spaces/ENG/pages/41/T", metadata_json)
        self.assertIn(b'"deprecated":{"value":{"booleanValue":true', metadata_json)
        self.assertIn(b'"modified_at":{"value":{"numberValue":1793491200', metadata_json)

    def test_a_fetched_page_stores_the_rendered_export_view_body(self):
        # The body is ``body.export_view.value``, stored as HTML for the Bedrock parser.
        _urls, store = self._run("https://acme.atlassian.net")
        self.assertIn(b"<p>hi</p>", store.objects[page_key("ENG", "41")])
