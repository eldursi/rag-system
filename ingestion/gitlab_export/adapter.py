"""GitLab as an engine adapter: list what changed since the sync state, fetch one doc.

Per allowlisted project, ``list_changes`` reads the default branch and its HEAD SHA (2 calls):

- same branch and SHA as the sync state: nothing is fetched; every stored key stays seen;
- a new SHA on the same branch: ``compare(stored, head)``; a rename is judged on each path
  separately (the old path is marked removed if it was in scope, the new path fetched if it is);
- no stored SHA, a changed default branch, a failed compare, ``compare_timeout``, or a compare of
  more than ``COMPARE_MAX_PATHS`` paths: the tree is walked and only files whose blob id differs
  from the stored one are fetched (a held-back blob is skipped by the engine).

In every case a stored file in ``reclaimable_keys`` (an identifier it lost in a conflict is free now)
is read again at HEAD, so it can claim that identifier.

The new branch and SHA go into ``Changes.cursors``; the engine keeps the old ones while a file of
the project is unread. A project that cannot be read is stale and keeps everything.
"""
from __future__ import annotations

from common.engine import (
    Changes, ChangesBuilder, Document, ScopeUnreadable, SyncState, reclaimable_keys, stored_keys_under,
)

from . import content
from .models import IDENTIFIER_KINDS, Diff, GitLabFile, ProjectHead, SourceDoc
from .ports import GitLabSource

# A compare has no blob ids, so a project whose export stopped mid-way would fetch the same paths
# again on every run; the tree walk skips each file already saved. 500 paths at the 80 a minute
# rate limit take 375 s, under 1 exporter call (900 s).
COMPARE_MAX_PATHS = 500
# GitLab cuts a compare at "Maximum diff files": default 1000, maximum 3000 (self-managed; not
# configurable on GitLab.com). https://docs.gitlab.com/administration/diff_limits/ (read 2026-11-26).
# The docs do not say that a cut list sets ``compare_timeout``, so a list this long is never trusted.
# COMPARE_MAX_PATHS must stay below it.
GITLAB_DIFF_FILES_LIMIT = 1000


def document_for(doc: SourceDoc) -> Document:
    """Render one GitLab doc for the engine: cleaned body, typed metadata file, front-matter
    identifiers, and the doc itself as the exact-row origin."""
    return Document(
        key=content.s3_key_for(doc.repo, doc.path),
        body=content.clean_markdown(doc.content),
        metadata_json=content.build_metadata(doc),
        identifiers=doc.identifiers,
        exact_eligible=content.is_exact_eligible(doc),
        origin=doc,
        version=doc.blob_id,
        label=doc.path,
        scope=doc.repo,
        path=doc.path,
    )


class GitLabAdapter:
    name = "gitlab"
    state_key = content.STATE_KEY
    key_prefix = f"{content.S3_PREFIX}/"
    cursor_fields = ("defaultBranch", "sha")
    optional_cursor_fields = ()
    identifier_kinds = IDENTIFIER_KINDS

    def __init__(self, source: GitLabSource) -> None:
        self._source = source

    @property
    def scopes(self) -> tuple[str, ...]:
        return tuple(self._source.projects)

    def scope_prefix(self, project: str) -> str:
        return content.s3_key_for(project, "")

    def list_changes(self, state: SyncState, scopes: tuple[str, ...] | None = None) -> Changes:
        out = ChangesBuilder()
        reclaim = reclaimable_keys(state)  # unchanged files that may now own an identifier
        for project in self.scopes if scopes is None else scopes:
            prefix = self.scope_prefix(project)
            stored = stored_keys_under(state, [prefix])
            prior = state.cursors.get(prefix)
            try:
                head = self._source.head(project)
                diffs = None
                if prior and prior["defaultBranch"] == head.branch:
                    if prior["sha"] == head.sha:
                        out.seen |= stored  # unchanged: 2 calls, nothing fetched but a reclaim
                        out.refs.update(self._reclaims(project, head, state, reclaim & stored))
                        out.cursors[prefix] = prior
                        continue
                    diffs = self._source.compare(project, prior["sha"], head.sha)
                    if diffs is not None and len(diffs) > COMPARE_MAX_PATHS:
                        diffs = None
                if diffs is None:
                    refs, seen, versions = self._walk(project, head, state)
                else:
                    refs, seen, versions = self._diffed(project, head, diffs, stored)
            except ScopeUnreadable as exc:
                out.keep_stale(state, project, prefix, exc.reason)
                continue
            out.refs.update(self._reclaims(project, head, state, (reclaim & seen) - set(refs)))
            out.refs.update(refs)
            out.seen |= seen
            out.versions.update(versions)
            out.cursors[prefix] = {"defaultBranch": head.branch, "sha": head.sha}
        return out.build(self.scopes if scopes is None else None)

    def _walk(self, project: str, head: ProjectHead, state: SyncState):
        """The full tree: fetch a file whose blob id differs from the stored one, or that is
        held-back (a file reverted to its stored blob must lose its deprecated flag); every
        listed file is seen."""
        refs: dict[str, GitLabFile] = {}
        versions: dict[str, str] = {}
        seen: set[str] = set()
        for f in self._source.list_tree(project, head):
            key = content.s3_key_for(project, f.path)
            seen.add(key)
            versions[key] = f.blob_id  # the held-back token
            entry = state.entries.get(key)
            if entry is None or entry.version != f.blob_id or key in state.held_back:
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
        return None if doc is None else document_for(doc)
