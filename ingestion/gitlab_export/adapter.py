"""GitLab as an engine adapter (ticket 27): list changes since the stored state, fetch one doc.

Today ``list_changes`` walks the whole allowlisted tree (``GitLabSource.list_files``) and reports
each file's blob id; ``fetch`` reads one file. The blob id lets the engine skip a quarantined file
whose blob has not changed, even when a force-push changed every commit (D-61). Ticket 18 lists
only the paths a compare reports as changed; the engine needs no change for that.
"""
from __future__ import annotations

from common.engine import Changes, Document, SyncState, stored_keys_under

from . import content, manifest
from .models import GitLabFile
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
        # list_files() never lists part of a repo (Codex H1); a repo it could not list is stale.
        listing = self._source.list_files()
        refs = {content.s3_key_for(f.repo, f.path): f for f in listing.files}
        # A stale project keeps every stored document: its keys count as seen (ticket 07).
        kept = stored_keys_under(state, [content.s3_key_for(project, "") for project in listing.stale])
        return Changes(
            refs=refs,
            seen_keys=listing.seen_keys | kept,
            versions={key: f.blob_id for key, f in refs.items()},  # the quarantine token (D-61)
            stale_scopes=dict(listing.stale),
        )

    def fetch(self, ref: GitLabFile) -> Document | None:
        doc = self._source.read_file(ref)
        return None if doc is None else manifest.document_for(doc)
