"""Unit tests for GitLabHttpSource (stdlib urllib client) with urlopen mocked - zero network.
Covers: case-insensitive pagination, malformed-content preservation,
and https base-url validation."""
import base64
import email.message
import json
import unittest
from unittest import mock

from gitlab_export.gitlab_client import GitLabHttpSource
from tests.fakes import read_listing


def _resp(body, headers=None):
    msg = email.message.Message()  # .get() is case-insensitive, like http.client.HTTPMessage
    for k, v in (headers or {}).items():
        msg[k] = v

    class FakeResp:
        def read(self):
            return json.dumps(body).encode("utf-8")

        headers = msg

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    return FakeResp()


def _b64(text):
    return base64.b64encode(text.encode("utf-8")).decode("ascii")


def make_router(routes):
    """routes: function(url) -> FakeResp. The default branch's HEAD is answered here (D-77)."""
    def fake_urlopen(req, timeout=None):  # noqa: ARG001
        if "/repository/branches/" in req.full_url:
            return _resp({"name": "main", "commit": {"id": "c1"}})
        return routes(req.full_url)
    return fake_urlopen


class TestGitLabHttpSource(unittest.TestCase):
    def _source(self):
        return GitLabHttpSource("https://gitlab.example.com", "tok", ("team/repo",), ())

    def test_requires_https_base_url(self):
        with self.assertRaises(ValueError):
            GitLabHttpSource("http://gitlab.example.com", "t", ("a/b",), ())
        with self.assertRaises(ValueError):
            GitLabHttpSource("https://user:pw@gitlab.example.com", "t", ("a/b",), ())

    def test_paginates_with_lowercase_next_page_header(self):
        # Page 1 returns a LOWERCASE x-next-page header - a case-sensitive lookup would stop here and
        # drop page 2. Each page has one markdown blob.
        def routes(url):
            if "/repository/tree" in url:
                if "page=2" in url:
                    return _resp([{"type": "blob", "path": "b.md"}], {"x-next-page": ""})
                return _resp([{"type": "blob", "path": "a.md"}], {"x-next-page": "2"})
            if "/repository/files/" in url:
                name = "a.md" if "a%2Emd" in url or "a.md" in url else "b.md"
                return _resp({"content": _b64(f"# {name}\nbody"), "last_commit_id": "c1"})
            return _resp({"default_branch": "main", "web_url": "https://gitlab.example.com/team/repo"})

        with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", make_router(routes)):
            listing = read_listing(self._source())
        self.assertEqual(sorted(d.path for d in listing.docs), ["a.md", "b.md"])  # both pages crawled
        self.assertEqual(len(listing.seen_keys), 2)

    def test_malformed_content_is_preserved_not_overwritten(self):
        # File listed in the tree (so it's in seen_keys) but its content is missing → it must be
        # OMITTED from docs (preserved), never written as an empty doc (D-61).
        def routes(url):
            if "/repository/tree" in url:
                return _resp([{"type": "blob", "path": "x.md"}], {"x-next-page": ""})
            if "/repository/files/" in url:
                return _resp({"last_commit_id": "c1"})  # no "content" key
            return _resp({"default_branch": "main", "web_url": "https://gitlab.example.com/team/repo"})

        with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", make_router(routes)):
            listing = read_listing(self._source())
        self.assertEqual(listing.docs, ())  # omitted, not an empty doc
        self.assertEqual(len(listing.seen_keys), 1)  # still seen → won't be tombstoned

    def test_a_non_object_file_response_leaves_one_file_unread(self):
        # D-61: a malformed response for 1 file must not crash the run; the file stays unread.
        def routes(url):
            if "/repository/tree" in url:
                return _resp([{"type": "blob", "path": "x.md"}], {"x-next-page": ""})
            if "/repository/files/" in url:
                return _resp(["not", "an", "object"])
            return _resp({"default_branch": "main", "web_url": "https://gitlab.example.com/team/repo"})

        with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", make_router(routes)):
            listing = read_listing(self._source())
        self.assertEqual(listing.docs, ())
        self.assertEqual(len(listing.incomplete_keys), 1)

    def test_enumeration_failure_raises_fail_closed(self):
        from common.engine import SourceUnavailable

        def routes(url):
            raise OSError("gitlab down")

        with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", make_router(routes)):
            with self.assertRaises(SourceUnavailable):
                read_listing(self._source())

    def test_consumes_only_dot_md_excludes_markdown_and_others(self):
        # Owner constraint (2026-07-16): ONLY `.md` is consumed. A `.markdown` file (the long-form
        # variant) and every non-Markdown blob must be excluded from both docs and seen_keys, so a
        # broadened extension list can't silently start indexing them.
        def routes(url):
            if "/repository/tree" in url:
                return _resp(
                    [
                        {"type": "blob", "path": "keep.md"},
                        {"type": "blob", "path": "drop.markdown"},
                        {"type": "blob", "path": "notes.txt"},
                        {"type": "blob", "path": "diagram.png"},
                    ],
                    {"x-next-page": ""},
                )
            if "/repository/files/" in url:
                return _resp({"content": _b64("# keep\nbody"), "last_commit_id": "c1"})
            return _resp({"default_branch": "main", "web_url": "https://gitlab.example.com/team/repo"})

        with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", make_router(routes)):
            listing = read_listing(self._source())
        self.assertEqual([d.path for d in listing.docs], ["keep.md"])  # only the .md file
        # non-.md blobs are never even "seen" (so they can't be tombstoned or indexed).
        self.assertEqual(set(listing.seen_keys), {"gitlab/team/repo/keep.md"})


class TestAllowedPathPrefixes(unittest.TestCase):
    """The path allowlist is an ADR-0010 control, and it was the untested half of the filter.

    Every other test in this file constructs the source with NO prefixes, which takes the
    `if not prefixes: return True` branch - so the branch that actually restricts scope was never
    exercised. `_allowed_path` matches on a SEGMENT boundary rather than a raw `startswith`, and
    that distinction is a fix with no regression test behind it: loosened back to
    `path.startswith(p)`, a repo approved for `docs` would start indexing `docs-private/`.

    Indexing content nobody approved is the failure ADR-0010 and invariant 13 exist to prevent,
    and it is silent - the documents simply appear in the corpus and become citable.
    """

    def _source_with(self, prefixes):
        return GitLabHttpSource("https://gitlab.example.com", "tok", ("team/repo",), prefixes)

    def _list(self, prefixes, paths):
        def routes(url):
            if "/repository/tree" in url:
                return _resp([{"type": "blob", "path": p} for p in paths], {"x-next-page": ""})
            if "/repository/files/" in url:
                return _resp({"content": _b64("# t\nbody"), "last_commit_id": "c1"})
            return _resp({"default_branch": "main", "web_url": "https://gitlab.example.com/team/repo"})

        with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", make_router(routes)):
            return self._list_paths(read_listing(self._source_with(prefixes)))

    @staticmethod
    def _list_paths(listing):
        return [d.path for d in listing.docs]

    def test_a_sibling_directory_sharing_the_prefix_is_NOT_indexed(self):
        # The defect this guards. "docs" must not admit "docs-private/" or "docsecret/".
        got = self._list(("docs",), [
            "docs/public.md",
            "docs-private/secret.md",
            "docsecret/other.md",
        ])
        self.assertEqual(got, ["docs/public.md"])

    def test_nested_paths_under_an_approved_prefix_are_indexed(self):
        got = self._list(("docs",), ["docs/a/b/deep.md", "docs/top.md"])
        self.assertEqual(sorted(got), ["docs/a/b/deep.md", "docs/top.md"])

    def test_a_trailing_slash_in_the_configured_prefix_behaves_identically(self):
        # ALLOWED_PATH_PREFIXES is operator-typed CSV, so "docs/" and "docs" must not differ.
        self.assertEqual(
            self._list(("docs/",), ["docs/public.md", "docs-private/secret.md"]),
            ["docs/public.md"],
        )

    def test_several_prefixes_admit_the_union_and_nothing_else(self):
        got = self._list(("docs", "runbooks"), [
            "docs/a.md",
            "runbooks/b.md",
            "internal/c.md",
        ])
        self.assertEqual(sorted(got), ["docs/a.md", "runbooks/b.md"])

    def test_an_excluded_path_is_not_even_SEEN(self):
        # seen_keys drives tombstoning. A path outside the allowlist must not appear there either:
        # "seen but not indexed" and "never in scope" are different states, and confusing them
        # would let the exporter tombstone documents it was never allowed to look at.
        def routes(url):
            if "/repository/tree" in url:
                return _resp(
                    [{"type": "blob", "path": "docs/in.md"}, {"type": "blob", "path": "docs-private/out.md"}],
                    {"x-next-page": ""},
                )
            if "/repository/files/" in url:
                return _resp({"content": _b64("# t\nbody"), "last_commit_id": "c1"})
            return _resp({"default_branch": "main", "web_url": "https://gitlab.example.com/team/repo"})

        with mock.patch("gitlab_export.gitlab_client.urllib.request.urlopen", make_router(routes)):
            listing = read_listing(self._source_with(("docs",)))
        self.assertEqual(set(listing.seen_keys), {"gitlab/team/repo/docs/in.md"})

    def test_no_prefixes_means_the_whole_repo_which_is_the_documented_default(self):
        # Pinned deliberately: an empty list is "the repo was approved whole", not "approve
        # nothing". Flipping that default would silently empty the corpus instead of widening it,
        # so it should be a decision rather than a refactor.
        got = self._list((), ["anywhere/a.md", "b.md"])
        self.assertEqual(sorted(got), ["anywhere/a.md", "b.md"])


if __name__ == "__main__":
    unittest.main()
