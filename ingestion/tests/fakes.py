"""In-memory fakes for the ingestion ports - the Python mirror of src/adapters/fake/*.
Let the I1 / tombstone logic be exercised with zero AWS (ADR-0013)."""
from __future__ import annotations

from gitlab_export import content
from gitlab_export.models import FileListing, GitLabFile, Identifier, SourceDoc, SourceListing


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
    """Fake GitLabSource. By default ``seen_keys`` is derived from the fetched docs (every doc
    listed was fetched). Pass ``extra_seen`` to simulate a file that exists but failed to fetch
    (in seen_keys, absent from docs) - exercises the H1 preservation path. Pass ``incomplete``
    with those same keys to also exercise the F3 watermark gate: a real adapter reports every
    preserved-but-unread key, so a fetch failure is visible instead of silently successful."""

    def __init__(
        self,
        docs: list[SourceDoc],
        extra_seen: tuple[str, ...] = (),
        incomplete: tuple[str, ...] = (),
    ) -> None:
        self._docs = docs
        self._extra_seen = extra_seen
        self._incomplete = incomplete

    def list_files(self) -> FileListing:
        # Every doc is listed with a content-derived blob id; an ``incomplete`` key is listed too
        # (split back into repo and path - any split recomposes to the same key) but reads as None.
        files = [GitLabFile(d.repo, d.path, content.content_sha(d.content)) for d in self._docs]
        files += [GitLabFile(*key.split("/", 2)[1:], "unread") for key in self._incomplete]
        seen = {content.s3_key_for(f.repo, f.path) for f in files} | set(self._extra_seen)
        return FileListing(files=tuple(files), seen_keys=frozenset(seen))

    def read_file(self, file: GitLabFile) -> SourceDoc | None:
        return next((d for d in self._docs if (d.repo, d.path) == (file.repo, file.path)), None)


def read_listing(source) -> SourceListing:
    """List then read every file, as the GitLab client did in one call before D-61: the shape the
    client tests assert on (read docs, seen keys, and the unread files as incomplete keys)."""
    listing = source.list_files()
    docs, incomplete = [], set()
    for f in listing.files:
        doc = source.read_file(f)
        if doc is None:
            incomplete.add(content.s3_key_for(f.repo, f.path))
        else:
            docs.append(doc)
    return SourceListing(tuple(docs), listing.seen_keys, frozenset(incomplete))
