"""GitLab as an engine adapter: list what changed since the sync state, fetch one doc.

For 1 allowlisted project, ``list_scope`` reads the default branch and its HEAD SHA (2 calls):

- same branch and SHA as the sync state: nothing is fetched; every stored key stays seen;
- a new SHA on the same branch: ``compare(stored, head)``; a rename is judged on each path
  separately (the old path is marked removed if it was in scope, the new path fetched if it is);
- no stored SHA, a changed default branch, a failed compare, ``compare_timeout``, or a compare of
  more than ``COMPARE_MAX_PATHS`` paths: the tree is walked and only files whose blob id differs
  from the stored one are fetched (a held-back blob is skipped by the engine).

Each stored document owns its own exact-index rows.

The new branch and SHA go into ``Changes.cursors``; the engine keeps the old ones while a file of
the project is unread. A project that cannot be read raises ``ScopeUnreadable``; the engine keeps
everything of it and marks it stale.
"""
from __future__ import annotations

from common.engine import Changes, Document, SyncState, stored_keys_under
from common.retry import WaitRequired

from . import content
from .models import IDENTIFIER_KINDS, Diff, GitLabFile, ProjectHead, SourceDoc
from .ports import GitLabSource

# A compare has no blob ids, so a project whose export stopped mid-way would fetch the same paths
# again on every run; the tree walk skips each file already saved. tests/sync-timing-bounds.test.ts
# checks that fetching this many paths fits the contract's batch budget at the GitLab rate limit.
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
    state_prefix = content.STATE_PREFIX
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

    def list_scope_resumable(self, state: SyncState, project: str, listing: dict | None, should_stop):
        """``(changes, listing, wait_seconds)`` (spec 3.1). An unchanged HEAD or a compare needs no listing (2 or 3
        calls). A tree walk is paged at the fixed HEAD commit: ``listing`` holds the head, the next page and the
        files so far. It pauses when ``should_stop()`` says so after a page, or on ``WaitRequired`` (changes None);
        a saved listing resumes at its next page, and a finished one gives the changes with no request."""
        prefix = self.scope_prefix(project)
        if listing is None or listing.get("project") != project:
            stored = stored_keys_under(state, [prefix])
            prior = state.cursors.get(prefix)
            head = self._source.head(project)
            if prior and prior["defaultBranch"] == head.branch:
                if prior["sha"] == head.sha:  # unchanged: 2 calls, nothing fetched
                    return Changes(refs={}, seen_keys=stored, cursors={prefix: prior}), None, 0
                diffs = self._source.compare(project, prior["sha"], head.sha)
                if diffs is not None and len(diffs) <= COMPARE_MAX_PATHS:
                    refs, seen, versions = self._diffed(project, head, diffs, stored)
                    # A compare has no blob ids, so a call cannot skip the paths an earlier call saved. If this
                    # call pauses, the engine saves this marker and the next call walks the tree at the same
                    # commit instead: the walk skips every saved blob, so the scope always moves forward.
                    resume = {"version": 1, "project": project, "head": [head.branch, head.sha, head.web_url],
                              "page": "1", "files": [], "finished": False}
                    return Changes(refs=refs, seen_keys=frozenset(seen), versions=versions,
                                   cursors={prefix: {"defaultBranch": head.branch, "sha": head.sha}}), resume, 0
            listing = {"version": 1, "project": project, "head": [head.branch, head.sha, head.web_url],
                       "page": "1", "files": [], "finished": False}
        head = ProjectHead(*listing["head"])
        page_of = getattr(self._source, "list_tree_page", None)
        if page_of is None:  # a source with no pages (test fakes): the whole tree at once
            listing["files"] = [[f.path, f.blob_id] for f in self._source.list_tree(project, head)]
            listing["finished"] = True
        while not listing["finished"]:
            try:
                batch, listing["page"] = page_of(project, head, listing["page"])
            except WaitRequired as wait:
                return None, listing, wait.seconds
            listing["files"].extend([f.path, f.blob_id] for f in batch)
            listing["finished"] = not listing["page"]
            if not listing["finished"] and should_stop():
                return None, listing, 0
        files = [GitLabFile(project, path, blob, head.branch, head.web_url, head.sha) for path, blob in listing["files"]]
        refs, seen, versions = self._walk(project, files, state)
        return Changes(refs=refs, seen_keys=frozenset(seen), versions=versions,
                       cursors={prefix: {"defaultBranch": head.branch, "sha": head.sha}}), listing, 0

    def _walk(self, project: str, files, state: SyncState):
        """The full tree: fetch a file whose blob id differs from the stored one, or that is
        held-back (a file reverted to its stored blob must lose its deprecated flag); every
        listed file is seen."""
        refs: dict[str, GitLabFile] = {}
        versions: dict[str, str] = {}
        seen: set[str] = set()
        for f in files:
            key = content.s3_key_for(project, f.path)
            seen.add(key)
            versions[key] = f.blob_id  # the held-back token
            entry = state.entries.get(key)
            if entry is None or entry.version != f.blob_id or key in state.held_back:
                refs[key] = f
        return refs, seen, versions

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
