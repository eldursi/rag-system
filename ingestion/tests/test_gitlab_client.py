"""GitLabHttpSource (stdlib urllib client) against a fake GitLab REST API - zero network.
Covers pagination, malformed replies, https base-url validation and the ``.md`` filter."""
import unittest

from common.engine import SourceUnavailable
from gitlab_export.adapter import GitLabAdapter
from gitlab_export.gitlab_client import GitLabHttpSource
from tests.support.runs import export_all
from tests.support.sources import GitLabApi, gitlab_http_source, read_listing, serving
from tests.support.stores import Exact, Store

PROJECT = "team/repo"


def listing(files, **api_options):
    api = GitLabApi({PROJECT: files}, **api_options)
    with serving(api):
        return read_listing(gitlab_http_source(api))


class TestGitLabHttpSource(unittest.TestCase):
    def test_requires_https_base_url(self):
        for base in ("http://gitlab.example.com", "https://user:pw@gitlab.example.com"):
            with self.subTest(base=base), self.assertRaises(ValueError):
                GitLabHttpSource(base, "t", ("a/b",))

    def test_paginates_with_lowercase_next_page_header(self):
        # The fake sends a lowercase x-next-page header: a case-sensitive lookup would stop after page 1.
        got = listing({"a.md": "# a\nbody", "b.md": "# b\nbody"}, page_size=1)
        self.assertEqual(sorted(d.path for d in got.docs), ["a.md", "b.md"])
        self.assertEqual(len(got.seen_keys), 2)

    def test_malformed_replies_leave_the_file_unread_not_empty(self):
        # A file listed in the tree but with a malformed reply is never written as an empty doc; it
        # stays seen (not marked removed) and unread (the run is incomplete).
        for reply in ({"last_commit_id": "c1"}, ["not", "an", "object"]):
            with self.subTest(reply=reply):
                got = listing({"x.md": reply})
                self.assertEqual(got.docs, ())
                self.assertEqual(len(got.seen_keys), 1)
                self.assertEqual(len(got.incomplete_keys), 1)

    def test_enumeration_failure_raises_fail_closed(self):
        api = GitLabApi({PROJECT: {}}, failing={PROJECT: OSError("gitlab down")})
        with serving(api), self.assertRaises(SourceUnavailable):
            export_all(GitLabAdapter(gitlab_http_source(api)), Store(), Exact())

    def test_consumes_only_dot_md(self):
        # Owner constraint: ONLY `.md` is consumed. A `.markdown` file and every non-Markdown blob
        # are excluded from both docs and seen_keys, so they can never be indexed or marked removed.
        got = listing({"keep.md": "# keep", "drop.markdown": "# d", "notes.txt": "n", "diagram.png": "p"})
        self.assertEqual([d.path for d in got.docs], ["keep.md"])
        self.assertEqual(set(got.seen_keys), {"gitlab/team/repo/keep.md"})

