"""GitLabHttpSource (stdlib urllib client) against a fake GitLab REST API - zero network.
Covers pagination, malformed replies, https base-url validation, the ``.md`` filter and the path
prefix allowlist."""
import unittest

from common.engine import SourceUnavailable
from gitlab_export.gitlab_client import GitLabHttpSource
from tests.support.sources import GitLabApi, gitlab_http_source, read_listing, serving

PROJECT = "team/repo"


def listing(files, prefixes=(), **api_options):
    api = GitLabApi({PROJECT: files}, **api_options)
    with serving(api):
        return read_listing(gitlab_http_source(api, prefixes))


class TestGitLabHttpSource(unittest.TestCase):
    def test_requires_https_base_url(self):
        for base in ("http://gitlab.example.com", "https://user:pw@gitlab.example.com"):
            with self.subTest(base=base), self.assertRaises(ValueError):
                GitLabHttpSource(base, "t", ("a/b",), ())

    def test_paginates_with_lowercase_next_page_header(self):
        # The fake sends a lowercase x-next-page header: a case-sensitive lookup would stop after page 1.
        got = listing({"a.md": "# a\nbody", "b.md": "# b\nbody"}, page_size=1)
        self.assertEqual(sorted(d.path for d in got.docs), ["a.md", "b.md"])
        self.assertEqual(len(got.seen_keys), 2)

    def test_malformed_replies_leave_the_file_unread_not_empty(self):
        # A file listed in the tree but with a malformed reply is never written as an empty doc; it
        # stays seen (not Tombstoned) and unread (the run is incomplete).
        for reply in ({"last_commit_id": "c1"}, ["not", "an", "object"]):
            with self.subTest(reply=reply):
                got = listing({"x.md": reply})
                self.assertEqual(got.docs, ())
                self.assertEqual(len(got.seen_keys), 1)
                self.assertEqual(len(got.incomplete_keys), 1)

    def test_enumeration_failure_raises_fail_closed(self):
        with self.assertRaises(SourceUnavailable):
            listing({}, failing={PROJECT: OSError("gitlab down")})

    def test_consumes_only_dot_md(self):
        # Owner constraint: ONLY `.md` is consumed. A `.markdown` file and every non-Markdown blob
        # are excluded from both docs and seen_keys, so they can never be indexed or Tombstoned.
        got = listing({"keep.md": "# keep", "drop.markdown": "# d", "notes.txt": "n", "diagram.png": "p"})
        self.assertEqual([d.path for d in got.docs], ["keep.md"])
        self.assertEqual(set(got.seen_keys), {"gitlab/team/repo/keep.md"})


class TestAllowedPathPrefixes(unittest.TestCase):
    """The path allowlist is an ADR-0010 control: a prefix matches on a SEGMENT boundary, not a raw
    ``startswith``, so a repo approved for ``docs`` never indexes ``docs-private/``. Indexing content
    nobody approved is silent: the documents simply become citable."""

    def test_prefixes_admit_exactly_the_paths_under_them(self):
        cases = [
            ("a sibling sharing the prefix is not indexed", ("docs",),
             ["docs/public.md", "docs-private/secret.md", "docsecret/other.md"], ["docs/public.md"]),
            ("nested paths are indexed", ("docs",), ["docs/a/b/deep.md", "docs/top.md"],
             ["docs/a/b/deep.md", "docs/top.md"]),
            ("a trailing slash behaves the same", ("docs/",), ["docs/public.md", "docs-private/secret.md"],
             ["docs/public.md"]),
            ("several prefixes admit the union", ("docs", "runbooks"), ["docs/a.md", "runbooks/b.md", "internal/c.md"],
             ["docs/a.md", "runbooks/b.md"]),
            # An empty list means "the repo was approved whole", not "approve nothing".
            ("no prefixes means the whole repo", (), ["anywhere/a.md", "b.md"], ["anywhere/a.md", "b.md"]),
        ]
        for name, prefixes, paths, admitted in cases:
            with self.subTest(name):
                got = listing({p: "# t\nbody" for p in paths}, prefixes)
                self.assertEqual(sorted(d.path for d in got.docs), admitted)
                # seen_keys drives Tombstones: a path outside the allowlist is not even seen.
                self.assertEqual(set(got.seen_keys), {f"gitlab/{PROJECT}/{p}" for p in admitted})
