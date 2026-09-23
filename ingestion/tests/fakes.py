"""In-memory fakes for the ingestion ports - the Python mirror of src/adapters/fake/*.
Let the I1 / tombstone logic be exercised with zero AWS (ADR-0013)."""
from __future__ import annotations

from gitlab_export import content
from gitlab_export.models import Identifier, SourceDoc, SourceListing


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

    def list_documents(self) -> SourceListing:
        seen = {content.s3_key_for(d.repo, d.path) for d in self._docs}
        seen.update(self._extra_seen)
        seen.update(self._incomplete)
        return SourceListing(
            docs=tuple(self._docs),
            seen_keys=frozenset(seen),
            incomplete_keys=frozenset(self._incomplete),
        )
