"""GitLab as an engine adapter: list what changed since the sync state, fetch one doc (D-77).

Per allowlisted project, ``list_changes`` reads the default branch and its HEAD SHA (2 calls):

- same branch and SHA as the sync state: nothing is fetched; every stored key stays seen;
- a new SHA on the same branch: ``compare(stored, head)``; a rename is judged on each path
  separately (the old path is Tombstoned if it was in scope, the new path fetched if it is);
- no stored SHA, a changed default branch, a failed compare, ``compare_timeout``, or an open
  exact-row rewrite window: the tree is walked and only files whose blob id differs from the
  stored one are fetched (a quarantined blob is skipped by the engine, D-61).

In every case a stored file in ``reclaimable_keys`` (an identifier it lost in a conflict is free now)
is read again at HEAD, so it can claim that identifier (audit #9).

The new branch and SHA go into ``Changes.cursors``; the engine keeps the old ones while a file of
the project is unread. A project that cannot be read is stale and keeps everything (ticket 07).

Compare-size cap (design 69 v5.3, slice 69b): a compare of more than ``COMPARE_MAX_PATHS`` paths
walks the tree instead. A compare has no blob ids, so a project whose export stopped mid-way would
fetch the same paths again on every run; the tree walk skips each file already saved.
"""
from __future__ import annotations

from common.engine import (
    Changes, Document, SyncState, fail_closed_when_every_scope_is_stale, reclaimable_keys, stored_keys_under,
)

from . import content, manifest
from .models import Diff, GitLabFile, ProjectHead, ProjectUnreadable
from .ports import GitLabSource

# 500 paths at the 80 a minute pacer take 375 s, under 1 exporter call (900 s).
COMPARE_MAX_PATHS = 500
# GitLab cuts a compare at "Maximum diff files": default 1000, maximum 3000 (self-managed; not
# configurable on GitLab.com). https://docs.gitlab.com/administration/diff_limits/ (read 2026-11-26).
# The docs do not say that a cut list sets ``compare_timeout``, so a list this long is never trusted.
# COMPARE_MAX_PATHS must stay below it (D-165).
GITLAB_DIFF_FILES_LIMIT = 1000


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
            raise manifest.corrupt("is corrupt") from exc
        return manifest.to_state(manifest.deserialize_manifest(text))

    def encode_state(self, state: SyncState) -> bytes:
        return manifest.serialize_manifest(manifest.from_state(state)).encode("utf-8")

    @property
    def scopes(self) -> tuple[str, ...]:
        return tuple(self._source.projects)

    def scope_prefix(self, project: str) -> str:
        return content.s3_key_for(project, "")

    def list_changes(self, state: SyncState, scopes: tuple[str, ...] | None = None) -> Changes:
        refs: dict[str, GitLabFile] = {}
        seen: set[str] = set()
        versions: dict[str, str] = {}
        stale: dict[str, str] = {}
        cursors: dict[str, dict[str, str]] = {}
        reclaim = reclaimable_keys(state)  # unchanged files that may now own an identifier (audit #9)
        for project in self.scopes if scopes is None else scopes:
            prefix = content.s3_key_for(project, "")
            stored = stored_keys_under(state, [prefix])
            prior = state.cursors.get(prefix)
            try:
                head = self._source.head(project)
                diffs = None
                if prior and prior["defaultBranch"] == head.branch:
                    if prior["sha"] == head.sha:
                        seen |= stored  # unchanged: 2 calls, nothing fetched but a reclaim
                        refs.update(self._reclaims(project, head, state, reclaim & stored))
                        cursors[prefix] = prior
                        continue
                    diffs = self._source.compare(project, prior["sha"], head.sha)
                    if diffs is not None and len(diffs) > COMPARE_MAX_PATHS:
                        diffs = None  # a compare has no blob ids: a resumed scope must walk (design 69)
                if diffs is None:
                    project_refs, project_seen, project_versions = self._walk(project, head, state)
                else:
                    project_refs, project_seen, project_versions = self._diffed(project, head, diffs, stored)
            except ProjectUnreadable as exc:
                # Ticket 07: a stale project keeps every stored document and its old cursor.
                stale[project] = exc.reason
                seen |= stored
                if prior:
                    cursors[prefix] = prior
                continue
            refs.update(self._reclaims(project, head, state, (reclaim & project_seen) - set(project_refs)))
            refs.update(project_refs)
            seen |= project_seen
            versions.update(project_versions)
            cursors[prefix] = {"defaultBranch": head.branch, "sha": head.sha}
        if scopes is None:  # a batch (design 69) applies the rule to its own scopes in the engine
            fail_closed_when_every_scope_is_stale(self._source.projects, stale)
        return Changes(
            refs=refs, seen_keys=frozenset(seen), versions=versions, stale_scopes=stale, cursors=cursors,
        )

    def _walk(self, project: str, head: ProjectHead, state: SyncState):
        """The full tree: fetch a file whose blob id differs from the stored one, or that is
        quarantined (a file reverted to its stored blob must lose its deprecated flag, D-101);
        every listed file is seen."""
        refs: dict[str, GitLabFile] = {}
        versions: dict[str, str] = {}
        seen: set[str] = set()
        for f in self._source.list_tree(project, head):
            key = content.s3_key_for(project, f.path)
            seen.add(key)
            versions[key] = f.blob_id  # the quarantine token (D-61)
            entry = state.entries.get(key)
            if entry is None or entry.version != f.blob_id or key in state.quarantined:
                refs[key] = f
        return refs, seen, versions

    @staticmethod
    def _reclaims(project: str, head: ProjectHead, state: SyncState, keys) -> dict[str, GitLabFile]:
        """Refs for unchanged stored files to read again at HEAD (``reclaimable_keys``)."""
        return {
            key: GitLabFile(project, state.entries[key].label, "", head.branch, head.web_url, head.sha)
            for key in keys
        }

    def _diffed(self, project: str, head: ProjectHead, diffs: tuple[Diff, ...], stored: frozenset[str]):
        """Apply a compare: each side of a diff is judged against the scope on its own path."""
        removed: set[str] = set()
        refs: dict[str, GitLabFile] = {}
        for d in diffs:
            if (d.deleted_file or d.renamed_file) and self._source.in_scope(d.old_path):
                removed.add(content.s3_key_for(project, d.old_path))
            if not d.deleted_file and self._source.in_scope(d.new_path):
                refs[content.s3_key_for(project, d.new_path)] = GitLabFile(
                    project, d.new_path, "", head.branch, head.web_url, head.sha
                )
        # A compare lists paths only: no blob id is known before the file is read.
        return refs, (set(stored) - removed) | set(refs), {}

    def fetch(self, ref: GitLabFile) -> Document | None:
        doc = self._source.read_file(ref)
        return None if doc is None else manifest.document_for(doc)
