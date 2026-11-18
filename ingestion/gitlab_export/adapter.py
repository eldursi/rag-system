"""GitLab as an engine adapter (ticket 27): list changes since the stored state, fetch one doc.

Today ``list_changes`` reads the whole allowlisted corpus through ``GitLabSource.list_documents``
(the HTTP client fetches file contents while it walks the tree), so ``fetch`` only renders a doc
that is already in memory. Ticket 18 moves the content fetch into ``fetch`` and lists only the
paths a compare reports as changed; the engine needs no change for that.
"""
from __future__ import annotations

from common.engine import Changes, Document, SyncState

from . import content, manifest
from .models import SourceDoc
from .ports import GitLabSource


class GitLabAdapter:
    name = "gitlab"
    state_key = manifest.MANIFEST_KEY

    def __init__(self, source: GitLabSource) -> None:
        self._source = source

    def decode_state(self, raw: bytes | None) -> SyncState:
        if raw is None:
            return manifest.to_state(manifest.deserialize_manifest(None))
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise manifest.ManifestCorruptError(
                f"gitlab manifest at {manifest.MANIFEST_KEY} is corrupt; refusing to sync"
            ) from exc
        return manifest.to_state(manifest.deserialize_manifest(text))

    def encode_state(self, state: SyncState) -> bytes:
        return manifest.serialize_manifest(manifest.from_state(state)).encode("utf-8")

    def list_changes(self, state: SyncState) -> Changes:
        # list_documents() MUST raise if it cannot enumerate an allowlisted repo (Codex H1). It
        # may omit a file it could not fetch, keeping its key in seen_keys and incomplete_keys (F3).
        listing = self._source.list_documents()
        return Changes(
            refs={content.s3_key_for(d.repo, d.path): d for d in listing.docs},
            seen_keys=listing.seen_keys,
            unread_keys=listing.incomplete_keys,
        )

    def fetch(self, ref: SourceDoc) -> Document:
        return manifest.document_for(ref)
