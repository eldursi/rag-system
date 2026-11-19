"""Ticket 18 (D-77): change-only scheduled sync, driven through ``run_sync`` on the shared engine.

GitLab: the project's default branch and HEAD SHA are compared with the sync state. An unchanged
project costs 2 API calls. A moved HEAD is diffed with ``repository/compare?straight=true``; a
rename is judged on its old and new path separately. The tree is walked (and diffed by blob id)
when there is no stored SHA, the default branch changed, compare fails or ``compare_timeout`` is
true. The new SHA is stored only when every changed document was written or quarantined.

Confluence: each space's current pages are listed without bodies (REST v2). A page is fetched only
when its version, space, parent or title changed; a move between configured spaces re-keys its
object; a page id missing from every configured space is Tombstoned.
"""
from __future__ import annotations

import base64
import json
import unittest
import urllib.parse
from unittest import mock

from common import engine
from common.engine import content_sha
from common.retry import RetryPolicy
from confluence_export import content as confluence_content
from confluence_export.adapter import ConfluenceAdapter
from confluence_export.confluence_client import ConfluenceHttpSource
from confluence_export.models import ConfluencePage, PageSummary
from gitlab_export import content
from gitlab_export.adapter import GitLabAdapter
from gitlab_export.gitlab_client import GitLabHttpSource, in_scope
from gitlab_export.models import Diff, GitLabFile, ProjectHead, SourceDoc
from tests.test_engine import Exact, Kb, Store
from tests.test_error_policy import _http_error, _resp

P = "team/docs"
WEB = f"https://gitlab.example.com/{P}"


def blob(raw) -> str:
    """A content-derived blob id, like git's."""
    return content_sha(raw if isinstance(raw, str) else raw.hex())


def key(path: str) -> str:
    return content.s3_key_for(P, path)


def modified(path):
    return Diff(path, path)


def added(path):
    return Diff(path, path, new_file=True)


def deleted(path):
    return Diff(path, path, deleted_file=True)


def renamed(old, new):
    return Diff(old, new, renamed_file=True)


class FakeGitLab:
    """A GitLabSource for one project: ``files`` is the tree at HEAD, ``diffs`` what compare
    reports (``None`` = compare failed or timed out, so the adapter walks the tree)."""

    def __init__(self, files, prefixes=()):
        self.projects = (P,)
        self.prefixes = prefixes
        self.branch, self.sha = "main", "s1"
        self.files = dict(files)
        self.diffs = None
        self.unreadable: set[str] = set()
        self.calls: list = []

    def push(self, sha, diffs, files):
        self.sha, self.diffs, self.files = sha, diffs, dict(files)

    def in_scope(self, path):
        return in_scope(path, self.prefixes)

    def head(self, project):
        self.calls.append("head")
        return ProjectHead(self.branch, self.sha, WEB)

    def compare(self, project, from_sha, to_sha):
        self.calls.append(("compare", from_sha, to_sha))
        return self.diffs

    def list_tree(self, project, head):
        self.calls.append("tree")
        return tuple(
            GitLabFile(project, p, blob(c), head.branch, WEB, head.sha)
            for p, c in self.files.items() if self.in_scope(p)
        )

    def read_file(self, file):
        self.calls.append(("read", file.path))
        raw = self.files[file.path]
        if file.path in self.unreadable:
            return None
        text = engine.readable_text(raw.encode("utf-8") if isinstance(raw, str) else raw, file.repo, file.path,
                                    blob(raw))
        return SourceDoc(file.path, file.repo, file.commit, text, f"{WEB}/-/blob/main/{file.path}", file.path,
                         blob_id=blob(raw))

    @property
    def reads(self):
        return [c[1] for c in self.calls if isinstance(c, tuple) and c[0] == "read"]


def sync(source, store):
    return engine.run_sync(GitLabAdapter(source), store, Exact(), Kb())


def state(store):
    return GitLabAdapter(None).decode_state(store.objects[GitLabAdapter.state_key])


def cursor(store):
    return state(store).cursors[content.s3_key_for(P, "")]


class TestGitLabChangeOnly(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        self.gitlab = FakeGitLab({"a.md": "# a", "b.md": "# b", "c.md": "# c"})
        sync(self.gitlab, self.store)  # first run: no stored SHA, so the tree is walked
        self.gitlab.calls.clear()

    def test_the_first_run_walks_the_tree_and_stores_the_branch_and_sha(self):
        self.assertEqual(cursor(self.store), {"defaultBranch": "main", "sha": "s1"})
        self.assertIn(key("a.md"), self.store.objects)

    def test_an_unchanged_project_reads_only_its_head(self):
        self.store.puts.clear()
        kb = Kb()
        result = engine.run_sync(GitLabAdapter(self.gitlab), self.store, Exact(), kb)
        self.assertEqual(self.gitlab.calls, ["head"])  # no compare, no tree, no download
        self.assertEqual((self.store.puts, self.store.deletes), ([], []))  # not even the state
        self.assertEqual(kb.calls, 1)  # StartIngestionJob still runs every night
        self.assertTrue(result.export_complete)

    def test_a_push_that_edits_deletes_and_renames_fetches_2_files_and_tombstones_2(self):
        self.gitlab.push("s2", (modified("a.md"), deleted("b.md"), renamed("c.md", "d.md")),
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
        fresh = Store()
        self.gitlab.diffs = ()
        sync(self.gitlab, fresh)
        self.assertIn("tree", self.gitlab.calls)
        self.assertEqual(sorted(self.gitlab.reads), ["a.md", "b.md", "c.md"])

    def test_an_unread_file_keeps_the_old_sha_so_the_next_run_retries(self):
        self.gitlab.push("s2", (modified("a.md"),), {"a.md": "# a v2", "b.md": "# b", "c.md": "# c"})
        self.gitlab.unreadable = {"a.md"}
        result = sync(self.gitlab, self.store)
        self.assertFalse(result.export_complete)
        self.assertEqual(cursor(self.store)["sha"], "s1")
        self.assertEqual(self.store.objects[key("a.md")], b"# a\n")  # kept
        self.gitlab.unreadable = set()
        self.gitlab.push("s3", (modified("a.md"),), {"a.md": "# a v2", "b.md": "# b", "c.md": "# c"})
        sync(self.gitlab, self.store)
        self.assertIn(("compare", "s1", "s3"), self.gitlab.calls)
        self.assertEqual(self.store.objects[key("a.md")], b"# a v2\n")
        self.assertEqual(cursor(self.store)["sha"], "s3")

    def test_a_quarantined_file_advances_the_sha_and_stays_quarantined_while_untouched(self):
        self.gitlab.push("s2", (added("bad.md"),), {**self.gitlab.files, "bad.md": b"\xff"})
        result = sync(self.gitlab, self.store)
        self.assertEqual((result.quarantined, result.export_complete), (1, True))
        self.assertEqual(cursor(self.store)["sha"], "s2")
        self.assertEqual(state(self.store).quarantined[key("bad.md")].version, blob(b"\xff"))
        self.gitlab.calls.clear()
        self.gitlab.push("s3", (modified("a.md"),), {**self.gitlab.files, "a.md": "# a v2"})
        result = sync(self.gitlab, self.store)
        self.assertEqual(self.gitlab.reads, ["a.md"])
        self.assertEqual(result.quarantined, 1)
        # A later walk skips it too: its blob id is unchanged (D-61).
        self.gitlab.calls.clear()
        self.gitlab.push("s4", None, self.gitlab.files)
        sync(self.gitlab, self.store)
        self.assertEqual(self.gitlab.reads, [])


class TestUpgradeFromTheManifest(unittest.TestCase):
    """A state written before D-77 loads; its first run reads everything once and writes no object."""

    def test_a_version_3_gitlab_manifest_walks_once_without_rewriting_objects(self):
        store, gitlab = Store(), FakeGitLab({"a.md": "# a"})
        sync(gitlab, store)
        current = json.loads(store.objects[GitLabAdapter.state_key])
        legacy = {"version": 3, "entries": [
            {**{k: v for k, v in e.items() if k != "blob_id"}, "commit_sha": "c0"} for e in current["entries"]
        ]}
        store.objects[GitLabAdapter.state_key] = json.dumps(legacy).encode()
        store.puts.clear()
        gitlab.calls.clear()
        result = sync(gitlab, store)
        self.assertIn("tree", gitlab.calls)
        self.assertEqual((gitlab.reads, result.written, result.sidecars_written), (["a.md"], 0, 0))
        self.assertEqual(store.puts, [GitLabAdapter.state_key])  # only the state, now version 4
        self.assertEqual(cursor(store)["sha"], "s1")

    def test_a_pre_d77_confluence_manifest_fetches_each_page_once_without_rewriting_objects(self):
        store, source = Store(), FakeConfluence({"ENG": [summary("1")]})
        confluence_sync(source, store)
        current = json.loads(store.objects[confluence_content.MANIFEST_KEY])
        legacy = {"pages": {f"ENG:{k.rsplit('/', 1)[1][:-3]}": {"key": k, "sha": e["sha"], "sidecar_sha": e["sidecar_sha"]}
                            for k, e in current["pages"].items()}}
        store.objects[confluence_content.MANIFEST_KEY] = json.dumps(legacy).encode()
        store.puts.clear()
        source.reads.clear()
        result = confluence_sync(source, store)
        self.assertEqual((source.reads, result.written, result.tombstoned), (["1"], 0, 0))
        self.assertEqual(store.puts, [confluence_content.MANIFEST_KEY])


class TestGitLabScope(unittest.TestCase):
    """Only ``.md`` files under the allowed prefixes; a rename is judged on each path separately."""

    def setUp(self):
        self.store = Store()
        self.gitlab = FakeGitLab({"docs/a.md": "# a", "src/s.md": "# s", "docs/img.png": "png"}, prefixes=("docs",))
        sync(self.gitlab, self.store)
        self.gitlab.calls.clear()

    def push(self, diffs, files):
        self.gitlab.push("s2", diffs, files)
        return sync(self.gitlab, self.store)

    def test_non_md_changes_and_paths_outside_the_prefixes_fetch_nothing(self):
        result = self.push(
            (modified("docs/img.png"), modified("src/s.md"), added("docs-private/x.md"), added("docs/notes.txt")),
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
class GitLabApi:
    def __init__(self, files, sha="s1", branch="main"):
        self.files, self.sha, self.branch = dict(files), sha, branch
        self.compare_reply: object = 404
        self.urls: list[str] = []

    def urlopen(self, req, timeout=None):  # noqa: ARG002
        url = req.full_url
        self.urls.append(url)
        if "/repository/branches/" in url:
            return _resp({"name": self.branch, "commit": {"id": self.sha}})
        if "/repository/compare" in url:
            if isinstance(self.compare_reply, int):
                raise _http_error(url, self.compare_reply)
            return _resp(self.compare_reply)
        if "/repository/tree" in url:
            tree = [{"type": "blob", "path": p, "id": content_sha(c)} for p, c in self.files.items()]
            return _resp(tree, {"X-Next-Page": ""})
        if "/repository/files/" in url:
            path = urllib.parse.unquote(urllib.parse.urlparse(url).path.split("/repository/files/", 1)[1])
            raw = self.files[path].encode("utf-8")
            return _resp({"content": base64.b64encode(raw).decode(), "blob_id": content_sha(self.files[path]),
                          "last_commit_id": self.sha})
        return _resp({"default_branch": self.branch, "web_url": WEB, "archived": False, "visibility": "internal"})

    def kinds(self):
        out = []
        for url in self.urls:
            path = urllib.parse.urlparse(url).path
            out.append(next((k for k in ("branches", "compare", "tree", "files") if f"/repository/{k}" in path), "project"))
        return out


def http_sync(api, store):
    source = GitLabHttpSource("https://gitlab.example.com", "tok", (P,), (),
                              retry=RetryPolicy(sleep=lambda s: None, jitter=lambda: 0.0))
    with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", api.urlopen):
        return engine.run_sync(GitLabAdapter(source), store, Exact(), Kb())


class TestGitLabClient(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        self.api = GitLabApi({"a.md": "# a", "b.md": "# b"}, branch="release/1.0")
        http_sync(self.api, self.store)
        self.api.urls.clear()

    def test_an_unchanged_project_costs_exactly_2_api_calls_and_no_download(self):
        http_sync(self.api, self.store)
        self.assertEqual(self.api.kinds(), ["project", "branches"])
        # The branch name is URL-encoded as one path segment.
        self.assertTrue(self.api.urls[1].endswith(f"/projects/{urllib.parse.quote(P, safe='')}/repository/branches/release%2F1.0"))

    def test_compare_is_asked_from_the_stored_sha_to_head_with_straight_true(self):
        self.api.sha = "s2"
        self.api.files["a.md"] = "# a v2"
        self.api.compare_reply = {"diffs": [{"old_path": "a.md", "new_path": "a.md", "new_file": False,
                                             "renamed_file": False, "deleted_file": False}],
                                  "compare_timeout": False}
        http_sync(self.api, self.store)
        compare = next(u for u in self.api.urls if "/repository/compare" in u)
        self.assertEqual(urllib.parse.parse_qs(urllib.parse.urlparse(compare).query),
                         {"from": ["s1"], "to": ["s2"], "straight": ["true"]})
        self.assertEqual(self.api.kinds(), ["project", "branches", "compare", "files"])
        self.assertIn("ref=s2", next(u for u in self.api.urls if "/repository/files/" in u))  # read at HEAD
        self.assertEqual(self.store.objects[key("a.md")], b"# a v2\n")

    def test_a_404_compare_walks_the_tree(self):
        self.api.sha = "s2"
        self.api.compare_reply = 404
        http_sync(self.api, self.store)
        self.assertEqual(self.api.kinds(), ["project", "branches", "compare", "tree"])  # blobs unchanged

    def test_compare_timeout_walks_the_tree(self):
        self.api.sha = "s2"
        self.api.files["b.md"] = "# b v2"
        self.api.compare_reply = {"diffs": [], "compare_timeout": True}  # the diffs may be incomplete
        http_sync(self.api, self.store)
        self.assertEqual(self.api.kinds(), ["project", "branches", "compare", "tree", "files"])
        self.assertEqual(self.store.objects[key("b.md")], b"# b v2\n")


# --- Confluence ----------------------------------------------------------------------------------
def summary(page_id, space="ENG", version=1, parent="p0", title=None):
    return PageSummary(space, page_id, version, parent, title or f"Page {page_id}")


class FakeConfluence:
    """A ConfluenceSource: ``pages`` maps a space key to its current page summaries."""

    spaces = ("ENG", "OPS")

    def __init__(self, pages):
        self.pages = pages
        self.reads: list[str] = []
        self.id_lookups: list[str] = []

    def space_id(self, space):
        self.id_lookups.append(space)
        return f"id-{space}"

    def list_space(self, space, space_id):
        assert space_id == f"id-{space}"
        return list(self.pages.get(space, ()))

    def read_page(self, s):
        self.reads.append(s.page_id)
        return ConfluencePage(space=s.space, page_id=s.page_id, title=s.title, version=s.version,
                              url=f"https://acme.atlassian.net/wiki/pages/{s.page_id}",
                              body_html=f"<p>{s.page_id} v{s.version}</p>", parent_id=s.parent_id)


def page_key(space, page_id):
    return f"{confluence_content.PAGE_PREFIX}{space}/{page_id}.html"


def confluence_sync(source, store):
    return engine.run_sync(ConfluenceAdapter(source), store, None, Kb())


class TestConfluenceChangeOnly(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        self.source = FakeConfluence({"ENG": [summary("1"), summary("2"), summary("3"), summary("4"), summary("5")]})
        confluence_sync(self.source, self.store)
        self.source.reads.clear()

    def test_only_pages_with_a_higher_version_or_a_changed_parent_or_title_are_fetched(self):
        self.source.pages = {"ENG": [summary("1", version=2), summary("2", parent="p9"), summary("3", title="New"),
                                     summary("4"), summary("5")]}
        result = confluence_sync(self.source, self.store)
        self.assertEqual(self.source.reads, ["1", "2", "3"])
        self.assertEqual(result.tombstoned, 0)

    def test_an_unchanged_space_fetches_nothing_and_rewrites_nothing(self):
        self.store.puts.clear()
        kb = Kb()
        engine.run_sync(ConfluenceAdapter(self.source), self.store, None, kb)
        self.assertEqual((self.source.reads, self.store.puts), ([], []))
        self.assertEqual(kb.calls, 1)

    def test_a_page_moved_between_configured_spaces_ends_up_under_its_new_key_only(self):
        self.source.pages = {"ENG": [summary(i) for i in "1234"], "OPS": [summary("5", space="OPS")]}
        result = confluence_sync(self.source, self.store)
        self.assertEqual(self.source.reads, ["5"])
        self.assertEqual(result.tombstoned, 1)
        self.assertIn(page_key("OPS", "5"), self.store.objects)
        self.assertNotIn(page_key("ENG", "5"), self.store.objects)
        self.assertNotIn(page_key("ENG", "5") + ".metadata.json", self.store.objects)

    def test_a_page_id_missing_from_every_configured_space_is_tombstoned(self):
        self.source.pages = {"ENG": [summary(i) for i in "1234"]}
        result = confluence_sync(self.source, self.store)
        self.assertEqual((self.source.reads, result.tombstoned), ([], 1))
        self.assertNotIn(page_key("ENG", "5"), self.store.objects)

    def test_the_space_id_is_resolved_once_and_kept_in_the_sync_state(self):
        self.assertEqual(sorted(self.source.id_lookups), ["ENG", "OPS"])
        confluence_sync(self.source, self.store)
        self.assertEqual(sorted(self.source.id_lookups), ["ENG", "OPS"])
        stored = ConfluenceAdapter(None).decode_state(self.store.objects[confluence_content.MANIFEST_KEY])
        self.assertEqual(stored.cursors[f"{confluence_content.PAGE_PREFIX}ENG/"], {"spaceId": "id-ENG"})

    def test_the_sync_state_keeps_version_parent_and_title_per_page(self):
        stored = ConfluenceAdapter(None).decode_state(self.store.objects[confluence_content.MANIFEST_KEY])
        entry = stored.entries[page_key("ENG", "1")]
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
            return _resp({"results": [{"id": "99", "key": "ENG"}]})
        if path.endswith("/api/v2/spaces/99/content/labels"):  # D-101: the space's labels
            return _resp({"results": [{"id": "7", "name": "deprecated", "prefix": "global"},
                                      {"id": "8", "name": "howto", "prefix": "global"}]})
        if path.endswith("/api/v2/labels/7/pages"):  # D-101: the space's pages with that label
            return _resp({"results": [{"id": "41", "title": "A", "spaceId": "99", "version": {"number": 3}}]})
        if path.endswith("/api/v2/spaces/99/pages"):
            query = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            if "cursor" not in query:
                link = '</wiki/api/v2/spaces/99/pages?cursor=c2&status=current&limit=250>; rel="next"'
                return _resp({"results": [{"id": "41", "title": "A", "parentId": "1", "spaceId": "99",
                                           "version": {"number": 3}}]}, {"Link": link})
            return _resp({"results": [{"id": "42", "title": "B", "parentId": None, "spaceId": "99",
                                       "version": {"number": 1}}]})
        page_id = path.rsplit("/", 1)[1]
        return _resp({"id": page_id, "title": "T", "parentId": "1", "spaceId": "99",
                      "version": {"number": 3, "createdAt": "2026-11-01T00:00:00.000Z"},
                      "body": {"export_view": {"value": "<p>hi</p>", "representation": "export_view"}},
                      "labels": {"results": [{"name": "deprecated"}]},
                      "_links": {"webui": f"/spaces/ENG/pages/{page_id}/T", "base": "https://acme.atlassian.net/wiki"}})


class TestConfluenceClient(unittest.TestCase):
    def _run(self, base_url):
        api = ConfluenceApi()
        source = ConfluenceHttpSource(base_url=base_url, email="e", api_token="t", spaces=["ENG"],
                                      retry=RetryPolicy(sleep=lambda s: None, jitter=lambda: 0.0))
        store = Store()
        with mock.patch("confluence_export.confluence_client.urllib.request.urlopen", api.urlopen):
            engine.run_sync(ConfluenceAdapter(source), store, None, Kb())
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
                    f"{api_root}/spaces/99/content/labels?limit=250",  # D-101: label-only changes
                    f"{api_root}/labels/7/pages?space-id=99&limit=250",
                    f"{api_root}/pages/41?body-format=export_view&include-labels=true",
                    f"{api_root}/pages/42?body-format=export_view&include-labels=true",
                ])

    def test_the_listing_reports_the_pages_labelled_deprecated(self):
        _urls, store = self._run("https://acme.atlassian.net")
        stored = ConfluenceAdapter(None).decode_state(store.objects[confluence_content.MANIFEST_KEY])
        self.assertEqual(stored.cursors[f"{confluence_content.PAGE_PREFIX}ENG/"], {"spaceId": "99", "deprecated": "41"})

    def test_a_fetched_page_carries_its_site_url_version_time_and_deprecated_label(self):
        _urls, store = self._run("https://api.atlassian.com/ex/confluence/c0ffee-1d")
        sidecar = store.objects[page_key("ENG", "41") + ".metadata.json"]
        self.assertIn(b"https://acme.atlassian.net/wiki/spaces/ENG/pages/41/T", sidecar)
        self.assertIn(b'"deprecated":{"value":{"booleanValue":true', sidecar)
        self.assertIn(b'"modified_at":{"value":{"numberValue":1793491200', sidecar)

    def test_a_fetched_page_stores_the_rendered_export_view_body(self):
        # D-126: the body is ``body.export_view.value``, stored as HTML for the Bedrock parser.
        _urls, store = self._run("https://acme.atlassian.net")
        self.assertIn(b"<p>hi</p>", store.objects[page_key("ENG", "41")])


if __name__ == "__main__":
    unittest.main()
