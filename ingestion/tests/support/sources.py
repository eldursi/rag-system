"""Fake sources: a minimal engine adapter, GitLab and Confluence source fakes, a fake GitLab REST
API behind ``urlopen``, and record builders."""
from __future__ import annotations

import base64
import hashlib
import urllib.parse
from contextlib import contextmanager
from dataclasses import dataclass, replace
from unittest import mock

from common.engine import Changes, Document, ListingUnavailable, ImportCheckpoint, content_sha, readable_text
from confluence_import.models import ConfluencePage, PageSummary
from gitlab_import.adapter import GitLabAdapter
from gitlab_import.gitlab_client import GitLabHttpSource, in_scope
from gitlab_import.models import GitLabFile, ProjectHead, SourceDoc

from .http_fakes import http_error, no_wait_retry, resp


# --- A minimal adapter: the engine contract without a real source --------------------------------------
class FakeAdapter:
    """Lists ``docs`` (key -> body) in project_or_space ``x`` and fetches them; ``unreadable`` keys fetch as None.
    ``metadata`` maps a key to the metadata file text it returns instead of the default."""

    name = "fake"
    checkpoint_prefix = "ingestion-state/fake/"
    key_prefix = "x/"
    projects_or_spaces = ("x",)
    cursor_fields = ()
    optional_cursor_fields = ()

    def __init__(self, docs: dict[str, str], unreadable=(), fail_listing=False, ids=None, metadata=None):
        self.docs = docs
        self.metadata = metadata or {}
        self.unreadable = set(unreadable)
        self.fail_listing = fail_listing
        self.ids = ids or {}
        self.fetched: list[str] = []
        self.seen_state: ImportCheckpoint | None = None

    def document_prefix(self, project_or_space: str) -> str:
        return project_or_space + "/"

    def list_scope(self, state: ImportCheckpoint, project_or_space: str) -> Changes:
        self.seen_state = state
        if self.fail_listing:
            raise RuntimeError("listing failed")
        return Changes(refs={key: key for key in self.docs}, seen_keys=frozenset(self.docs))

    def list_documents(self, state, project_or_space, listing, should_stop):
        return self.list_scope(state, project_or_space), None, 0

    def fetch(self, ref: str) -> Document | None:
        self.fetched.append(ref)
        if ref in self.unreadable:
            return None
        return Document(
            key=ref, body=self.docs[ref], metadata_json=self.metadata.get(ref, '{"t":"%s"}' % ref),
        )


class TwoScopeAdapter:
    """Lists ``docs`` (key -> body) in projects_or_spaces ``x`` and ``y``; each listed project_or_space stores the cursor
    ``{"v": version}``. A project_or_space in ``unreadable_scopes`` raises ``ListingUnavailable``."""

    name = "fake2"
    checkpoint_prefix = "ingestion-state/fake2/"
    key_prefix = ""
    projects_or_spaces = ("x", "y")
    cursor_fields = ("v",)
    optional_cursor_fields = ()

    def __init__(self, docs: dict[str, str], version="1", unreadable_scopes=()):
        self.docs, self.version, self.unreadable_scopes = docs, version, set(unreadable_scopes)

    def document_prefix(self, project_or_space: str) -> str:
        return project_or_space + "/"

    def list_scope(self, state: ImportCheckpoint, project_or_space: str) -> Changes:
        if project_or_space in self.unreadable_scopes:
            raise ListingUnavailable(f"{project_or_space} answered 503")
        prefix = self.document_prefix(project_or_space)
        keys = [k for k in self.docs if k.startswith(prefix)]
        return Changes(refs={k: k for k in keys}, seen_keys=frozenset(keys), cursors={prefix: {"v": self.version}})

    def list_documents(self, state, project_or_space, listing, should_stop):
        return self.list_scope(state, project_or_space), None, 0

    def fetch(self, ref: str) -> Document | None:
        return Document(key=ref, body=self.docs[ref], metadata_json='{"t":"%s"}' % ref)


# --- GitLab ---------------------------------------------------------------------------------------
def gitlab_doc(path="a.md", repo="r", body="hello", title="A", ids=()) -> SourceDoc:
    return SourceDoc(path, repo, "c1", body, f"http://u/{path}", title, ids)


class FakeGitLab:
    """A GitLabSource with one project per repo of ``docs``. The HEAD SHA is derived from the
    project's files and compare always fails, so a moved HEAD walks the tree and fetches only the
    files whose blob id changed. A key in ``unread`` is listed in the tree but reads as None."""

    def __init__(self, docs: list[SourceDoc], unread: tuple[str, ...] = ()) -> None:
        self._docs = docs
        # Split back into repo and path - any split recomposes to the same key.
        self._unread = {tuple(key.split("/", 2)[1:]) for key in unread}
        self.projects = tuple(sorted({d.repo for d in docs} | {repo for repo, _ in self._unread}))
        self.reads: list[str] = []

    def _blobs(self, project: str) -> dict[str, str]:
        blobs = {d.path: _doc_blob(d) for d in self._docs if d.repo == project}
        blobs.update({path: "unread" for repo, path in self._unread if repo == project})
        return blobs

    def in_scope(self, path: str) -> bool:
        return in_scope(path)

    def head(self, project: str) -> ProjectHead:
        return ProjectHead("main", content_sha(repr(sorted(self._blobs(project).items()))))

    def compare(self, project: str, from_sha: str, to_sha: str) -> None:
        return None

    def list_tree(self, project: str, head: ProjectHead) -> tuple[GitLabFile, ...]:
        return tuple(GitLabFile(project, path, blob, head.branch, "", head.sha)
                     for path, blob in self._blobs(project).items() if self.in_scope(path))

    def read_file(self, file: GitLabFile) -> SourceDoc | None:
        self.reads.append(file.path)
        doc = next((d for d in self._docs if (d.repo, d.path) == (file.repo, file.path)), None)
        return None if doc is None else replace(doc, blob_id=_doc_blob(doc))


def _doc_blob(doc: SourceDoc) -> str:
    """The fake blob id covers everything a real file holds (title and identifiers come from its
    front matter), so any change to the doc is a new blob."""
    return content_sha(repr((doc.content, doc.title, doc.identifiers)))


PROJECT = "team/docs"
WEB = f"https://gitlab.example.com/{PROJECT}"


def blob(raw) -> str:
    """A content-derived blob id, like git's."""
    return hashlib.sha256(raw if isinstance(raw, bytes) else raw.encode("utf-8")).hexdigest()


class FakeGitLabProject:
    """A GitLabSource for one project (``PROJECT``): ``files`` is the tree at HEAD (path -> text or
    bytes), ``diffs`` what compare reports (``None``: compare failed or timed out, so the adapter
    walks the tree). ``push`` moves HEAD. ``calls`` records "head", "tree", ("compare", from, to)
    and ("read", path)."""

    def __init__(self, files):
        self.projects = (PROJECT,)
        self.branch, self.sha = "main", "s1"
        self.files = dict(files)
        self.diffs = None
        self.unreadable: set[str] = set()
        self.calls: list = []

    def push(self, sha, diffs, files):
        self.sha, self.diffs, self.files = sha, diffs, dict(files)

    def in_scope(self, path):
        return in_scope(path)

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
        text = readable_text(raw.encode("utf-8") if isinstance(raw, str) else raw, file.repo, file.path, blob(raw))
        return SourceDoc(file.path, file.repo, file.commit, text, f"{WEB}/-/blob/main/{file.path}", file.path,
                         blob_id=blob(raw))

    @property
    def reads(self):
        return [c[1] for c in self.calls if isinstance(c, tuple) and c[0] == "read"]


class GitLabApi:
    """GitLab REST v4 behind ``urlopen``.

    ``projects`` maps a project to its files at HEAD, path -> content. A content is the raw text or
    bytes, a ``(blob id, raw)`` pair, or a dict or list that is sent as-is as a malformed file reply.
    ``sha`` is the HEAD of every project; ``None`` derives it from the project's files. ``compare``
    is an HTTP status to answer, or the compare reply body. ``failing`` maps a project to an HTTP
    status or an exception for every request of that project. ``failures`` maps a path to a list
    of ``(status, retry_after)`` answered before its content (``None``: 503 on every attempt).
    ``page_size`` splits the tree listing into pages linked by a lowercase ``x-next-page`` header."""

    def __init__(self, projects, *, branch="main", sha=None, compare=404, failing=None, page_size=None):
        self.projects = projects
        self.branch, self.sha, self.compare = branch, sha, compare
        self.failing = dict(failing or {})
        self.failures: dict[str, list | None] = {}
        self.page_size = page_size
        self.urls: list[str] = []
        self.file_reads: list[str] = []
        self.project_reads: list[str] = []

    @staticmethod
    def _blob(content) -> str:
        if isinstance(content, tuple):
            return content[0]
        return blob(content) if isinstance(content, (str, bytes)) else "malformed"

    def head_sha(self, project: str) -> str:
        files = self.projects[project]
        return self.sha or content_sha(repr(sorted((p, self._blob(c)) for p, c in files.items())))

    def urlopen(self, req, timeout=None):  # noqa: ARG002
        url = req.full_url
        self.urls.append(url)
        parsed = urllib.parse.urlparse(url)
        pid, _, tail = parsed.path.split("/projects/", 1)[1].partition("/")
        project = urllib.parse.unquote(pid)
        if not tail:
            self.project_reads.append(project)
        if project in self.failing:
            failure = self.failing[project]
            raise http_error(url, failure) if isinstance(failure, int) else failure
        files = self.projects[project]
        if not tail:
            return resp({"default_branch": self.branch, "web_url": f"https://gitlab.example.com/{project}"})
        if tail.startswith("repository/branches/"):
            return resp({"name": self.branch, "commit": {"id": self.head_sha(project)}})
        if tail == "repository/compare":
            if isinstance(self.compare, int):
                raise http_error(url, self.compare)
            return resp(self.compare)
        if tail == "repository/tree":
            tree = [{"type": "blob", "path": p, "id": self._blob(c)} for p, c in files.items()]
            if not self.page_size:
                return resp(tree, {"x-next-page": ""})
            page = int(urllib.parse.parse_qs(parsed.query).get("page", ["1"])[0])
            more = page * self.page_size < len(tree)
            body = tree[(page - 1) * self.page_size: page * self.page_size]
            return resp(body, {"x-next-page": str(page + 1) if more else ""})
        path = urllib.parse.unquote(tail.removeprefix("repository/files/"))
        self.file_reads.append(path)
        if path in self.failures:
            queue = self.failures[path]
            if queue is None:
                raise http_error(url, 503)
            if queue:
                status, retry_after = queue.pop(0)
                raise http_error(url, status, retry_after)
        content = files[path]
        if isinstance(content, (dict, list)):
            return resp(content)
        raw = content[1] if isinstance(content, tuple) else content
        raw = raw.encode("utf-8") if isinstance(raw, str) else raw
        return resp({"content": base64.b64encode(raw).decode(), "blob_id": self._blob(content),
                     "last_commit_id": self.head_sha(project)})

    def kinds(self) -> list[str]:
        """Each request so far as "project", "branches", "compare", "tree" or "files"."""
        return [
            next((k for k in ("branches", "compare", "tree", "files") if f"/repository/{k}" in u), "project")
            for u in self.urls
        ]


def gitlab_http_source(api: GitLabApi, retry=None) -> GitLabHttpSource:
    return GitLabHttpSource("https://gitlab.example.com", "tok", tuple(api.projects),
                            retry=retry or no_wait_retry())


@contextmanager
def serving(api: GitLabApi):
    """Route the GitLab client's requests to ``api``."""
    with mock.patch("gitlab_import.gitlab_client.urllib.request.urlopen", api.urlopen):
        yield


@dataclass(frozen=True)
class Listing:
    """What a full listing read: the docs read, the keys proved to exist, and the unread keys."""

    docs: tuple[SourceDoc, ...]
    seen_keys: frozenset[str]
    incomplete_keys: frozenset[str] = frozenset()


def read_listing(source) -> Listing:
    """List every project of a source from an empty sync state (a full tree walk) through the GitLab
    adapter, then read every listed file. A project that cannot be listed raises ``ListingUnavailable``."""
    adapter = GitLabAdapter(source)
    listed = [adapter.list_documents(ImportCheckpoint(), project, None, lambda: False)[0] for project in adapter.projects_or_spaces]
    docs, incomplete = [], set()
    for key, f in ((k, v) for changes in listed for k, v in changes.refs.items()):
        doc = source.read_file(f)
        if doc is None:
            incomplete.add(key)
        else:
            docs.append(doc)
    return Listing(tuple(docs), frozenset().union(*(c.seen_keys for c in listed)), frozenset(incomplete))


# --- Confluence -----------------------------------------------------------------------------------
def confluence_page(page_id, space="ENG", version=1, parent="p0", title=None, body=None,
                    deprecated=False, updated_at="") -> ConfluencePage:
    page_id = str(page_id)
    return ConfluencePage(
        space=space, page_id=page_id, title=title or f"Page {page_id}", version=version,
        url=f"https://x.atlassian.net/wiki/spaces/{space}/pages/{page_id}",
        body_html=f"<p>{page_id} v{version}</p>" if body is None else body,
        updated_at=updated_at, deprecated=deprecated, parent_id=parent,
    )


def confluence_page_key(space: str, page_id) -> str:
    return f"confluence/{space}/{page_id}.html"


class FakeConfluence:
    """A ConfluenceSource: ``pages`` maps a space key to its current pages; the listing reports each
    page without its body. ``spaces`` defaults to the keys of ``pages``. A space in ``failing``
    cannot be listed; a page id in ``unread`` reads as None; reading page ``kill_at`` raises (the
    Lambda dies there). ``reads`` and ``id_lookups`` record the calls."""

    def __init__(self, pages: dict[str, list[ConfluencePage]], spaces=None, kill_at=None) -> None:
        self.pages = pages
        self.spaces = tuple(spaces or sorted(pages))
        self.kill_at = None if kill_at is None else str(kill_at)
        self.failing: set[str] = set()
        self.unread: set[str] = set()
        self.reads: list[str] = []
        self.id_lookups: list[str] = []

    def space_id(self, space):
        self.id_lookups.append(space)
        return f"id-{space}"

    def list_space(self, space, space_id):
        if space in self.failing:
            raise ListingUnavailable("Confluence API 503")
        return [PageSummary(p.space, p.page_id, p.version, p.parent_id, p.title, p.deprecated)
                for p in self.pages.get(space, [])]

    def read_page(self, summary):
        if summary.page_id == self.kill_at:
            raise RuntimeError("the Lambda timed out here")
        self.reads.append(summary.page_id)
        if summary.page_id in self.unread:
            return None
        return next(p for p in self.pages[summary.space] if p.page_id == summary.page_id)
