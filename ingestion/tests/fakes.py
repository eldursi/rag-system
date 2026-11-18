"""In-memory fakes for the ingestion ports - the Python mirror of src/adapters/fake/*.
Let the I1 / tombstone logic be exercised with zero AWS (ADR-0013)."""
from __future__ import annotations

from dataclasses import replace

from common.engine import SyncState
from gitlab_export import content
from gitlab_export.adapter import GitLabAdapter
from gitlab_export.gitlab_client import in_scope
from gitlab_export.models import GitLabFile, Identifier, ProjectHead, SourceDoc, SourceListing


class FakeStore:
    def __init__(self) -> None:
        self.objects: dict[str, str] = {}
        self.put_calls: list[str] = []  # ordered keys written (to assert I1 skips)
        self.delete_calls: list[str] = []

    def get_text(self, key: str) -> str | None:
        return self.objects.get(key)

    def put_text(self, key: str, body: str, content_type: str) -> None:
        self.objects[key] = body
        self.put_calls.append(key)

    def delete(self, key: str) -> None:
        self.objects.pop(key, None)
        self.delete_calls.append(key)


class FakeExactIndex:
    def __init__(self) -> None:
        self.rows: dict[str, SourceDoc] = {}
        self.put_calls: list[str] = []
        self.delete_calls: list[str] = []

    def put_identifier(self, identifier: Identifier, doc: SourceDoc) -> None:
        self.rows[identifier.key] = doc
        self.put_calls.append(identifier.key)

    def delete_identifier(self, identifier: Identifier) -> None:
        self.rows.pop(identifier.key, None)
        self.delete_calls.append(identifier.key)


class FakeKbSync:
    def __init__(self) -> None:
        self.ingest_count = 0

    def start_ingest(self) -> None:
        self.ingest_count += 1


class FakeGitLab:
    """Fake GitLabSource with one project per repo of ``docs``. The HEAD SHA is derived from the
    project's files and compare always fails, so a moved HEAD walks the tree and fetches only the
    files whose blob id changed (D-77). A key in ``incomplete`` (or ``extra_seen``) is listed in the
    tree but reads as None: an unread file, which exercises the H1 preservation path and the F3
    watermark gate."""

    def __init__(
        self,
        docs: list[SourceDoc],
        extra_seen: tuple[str, ...] = (),
        incomplete: tuple[str, ...] = (),
    ) -> None:
        self._docs = docs
        # Split back into repo and path - any split recomposes to the same key.
        self._unread = {tuple(key.split("/", 2)[1:]) for key in (*extra_seen, *incomplete)}
        self.projects = tuple(sorted({d.repo for d in docs} | {repo for repo, _ in self._unread}))

    def _blobs(self, project: str) -> dict[str, str]:
        blobs = {d.path: _blob(d) for d in self._docs if d.repo == project}
        blobs.update({path: "unread" for repo, path in self._unread if repo == project})
        return blobs

    def in_scope(self, path: str) -> bool:
        return in_scope(path, ())

    def head(self, project: str) -> ProjectHead:
        return ProjectHead("main", content.content_sha(repr(sorted(self._blobs(project).items()))))

    def compare(self, project: str, from_sha: str, to_sha: str) -> None:
        return None

    def list_tree(self, project: str, head: ProjectHead) -> tuple[GitLabFile, ...]:
        return tuple(GitLabFile(project, path, blob, head.branch, "", head.sha)
                     for path, blob in self._blobs(project).items() if self.in_scope(path))

    def read_file(self, file: GitLabFile) -> SourceDoc | None:
        doc = next((d for d in self._docs if (d.repo, d.path) == (file.repo, file.path)), None)
        return None if doc is None else replace(doc, blob_id=_blob(doc))


def _blob(doc: SourceDoc) -> str:
    """The fake blob id covers everything a real file holds (title and identifiers come from its
    front matter), so any change to the doc is a new blob."""
    return content.content_sha(repr((doc.content, doc.title, doc.identifiers)))


def read_listing(source) -> SourceListing:
    """List a source from an empty sync state (a full tree walk) through the GitLab adapter, then
    read every listed file: the shape the client tests assert on (read docs, seen keys, and the
    unread files as incomplete keys)."""
    changes = GitLabAdapter(source).list_changes(SyncState())
    docs, incomplete = [], set()
    for key, f in changes.refs.items():
        doc = source.read_file(f)
        if doc is None:
            incomplete.add(key)
        else:
            docs.append(doc)
    return SourceListing(tuple(docs), changes.seen_keys, frozenset(incomplete))
