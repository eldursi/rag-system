// GitLab as an engine adapter: list what changed since the sync state, fetch 1 document.
//
// For 1 allowlisted project, `listDocuments` reads the default branch and its HEAD SHA (2 calls):
//
// - same branch and SHA as the sync state: nothing is fetched; every stored key stays seen;
// - a new SHA on the same branch: `compare(stored, head)`; a rename is judged on each path separately (the
//   old path is marked removed if it was in scope, the new path fetched if it is);
// - no stored SHA, a changed default branch, a failed compare, `compare_timeout`, or a compare of more than
//   `COMPARE_MAX_PATHS` paths: the tree is walked and only files whose blob id differs from the stored one
//   are fetched (a held-back blob is skipped by the engine).
//
// The new branch and SHA go into `Changes.cursors`; the engine keeps the old ones while a file of the project
// is unread. A project that cannot be read throws `ListingUnavailable`; the engine keeps everything of it and
// marks it unreadable.
import type { Document, ImportCheckpoint } from './engine-state.js';
import { storedKeysUnder } from './engine-state.js';
import type { Listed, Listing, SourceAdapter } from './engine-run.js';
import { GITLAB_SOURCE, documentFor, s3KeyFor } from './gitlab-content.js';
import type { Diff, GitLabFile, GitLabSource, PagedGitLabSource, ProjectHead } from './gitlab-source.js';
import { WaitRequired } from './retry.js';

// A compare has no blob ids, so a project whose import stopped mid-way would fetch the same paths again on
// every run; the tree walk skips each file already saved. tests/sync-timing-bounds.test.ts checks that
// fetching this many paths fits the contract's batch budget at the GitLab rate limit.
export const COMPARE_MAX_PATHS = 500;
// GitLab cuts a compare at "Maximum diff files": default 1000, maximum 3000 (self-managed; not configurable
// on GitLab.com). https://docs.gitlab.com/administration/diff_limits/ (read 2026-11-26). The docs do not say
// that a cut list sets `compare_timeout`, so a list this long is never trusted. COMPARE_MAX_PATHS must stay below it.
export const GITLAB_DIFF_FILES_LIMIT = 1000;

/** The saved tree listing of 1 project: the head, the next page and the files so far. */
interface TreeListing extends Listing {
  version: 1;
  project: string;
  head: [string, string, string]; // branch, sha, web URL
  page: string;
  files: [string, string][]; // path, blob id
  finished: boolean;
}

const isPaged = (source: GitLabSource): source is PagedGitLabSource => typeof source.listTreePage === 'function';

const newListing = (project: string, head: ProjectHead): TreeListing =>
  ({ version: 1, project, head: [head.branch, head.sha, head.webUrl], page: '1', files: [], finished: false });

export class GitLabAdapter implements SourceAdapter<GitLabFile> {
  readonly name = GITLAB_SOURCE.name;
  readonly checkpointPrefix = GITLAB_SOURCE.checkpointPrefix;
  readonly keyPrefix = GITLAB_SOURCE.keyPrefix;
  readonly cursorFields = GITLAB_SOURCE.cursorFields;
  readonly optionalCursorFields = GITLAB_SOURCE.optionalCursorFields;

  constructor(private readonly source: GitLabSource) {}

  get projectsOrSpaces(): readonly string[] {
    return this.source.projects;
  }

  documentPrefix(project: string): string {
    return GITLAB_SOURCE.documentPrefix(project);
  }

  /**
   * An unchanged HEAD or a compare needs no listing (2 or 3 calls). A tree walk is paged at the fixed HEAD
   * commit: `listing` holds the head, the next page and the files so far. It pauses when `shouldStop()` says
   * so after a page, or on `WaitRequired` (changes null); a saved listing resumes at its next page, and a
   * finished one gives the changes with no request.
   */
  async listDocuments(
    state: ImportCheckpoint, project: string, saved: Listing | null, shouldStop: () => boolean,
  ): Promise<Listed<GitLabFile>> {
    const prefix = this.documentPrefix(project);
    let listing = saved as TreeListing | null;
    if (listing === null || listing.project !== project) {
      const stored = storedKeysUnder(state, [prefix]);
      const prior = state.cursors.get(prefix);
      const head = await this.source.head(project);
      if (prior && prior.defaultBranch === head.branch) {
        if (prior.sha === head.sha) { // unchanged: 2 calls, nothing fetched
          return { changes: { refs: new Map(), seenKeys: stored, cursors: new Map([[prefix, prior]]) }, listing: null, waitSeconds: 0 };
        }
        const diffs = await this.source.compare(project, prior.sha!, head.sha);
        if (diffs !== null && diffs.length <= COMPARE_MAX_PATHS) {
          const { refs, seen, versions } = this.diffed(project, head, diffs, stored);
          // A compare has no blob ids, so a call cannot skip the paths an earlier call saved. If this call
          // pauses, the engine saves this marker and the next call walks the tree at the same commit
          // instead: the walk skips every saved blob, so the project always moves forward.
          return {
            changes: { refs, seenKeys: seen, versions, cursors: new Map([[prefix, { defaultBranch: head.branch, sha: head.sha }]]) },
            listing: newListing(project, head),
            waitSeconds: 0,
          };
        }
      }
      listing = newListing(project, head);
    }
    const head: ProjectHead = { branch: listing.head[0], sha: listing.head[1], webUrl: listing.head[2] };
    if (!isPaged(this.source)) { // a source with no pages (test fakes): the whole tree at once
      listing.files = (await this.source.listTree(project, head)).map((f) => [f.path, f.blobId]);
      listing.finished = true;
    }
    while (!listing.finished) {
      try {
        const [files, next] = await (this.source as PagedGitLabSource).listTreePage(project, head, listing.page);
        listing.page = next;
        listing.files.push(...files.map((f): [string, string] => [f.path, f.blobId]));
      } catch (e) {
        if (e instanceof WaitRequired) return { changes: null, listing, waitSeconds: e.seconds };
        throw e;
      }
      listing.finished = !listing.page;
      if (!listing.finished && shouldStop()) return { changes: null, listing, waitSeconds: 0 };
    }
    const files = listing.files.map(([path, blob]): GitLabFile => ({
      repo: project, path, blobId: blob, ref: head.branch, webUrl: head.webUrl, commit: head.sha,
    }));
    const { refs, seen, versions } = this.walk(project, files, state);
    return {
      changes: { refs, seenKeys: seen, versions, cursors: new Map([[prefix, { defaultBranch: head.branch, sha: head.sha }]]) },
      listing,
      waitSeconds: 0,
    };
  }

  /**
   * The full tree: fetch a file whose blob id differs from the stored one, or that is held back (a file
   * reverted to its stored blob must lose its deprecated flag); every listed file is seen.
   */
  private walk(project: string, files: readonly GitLabFile[], state: ImportCheckpoint) {
    const refs = new Map<string, GitLabFile>();
    const versions = new Map<string, string>();
    const seen = new Set<string>();
    for (const f of files) {
      const key = s3KeyFor(project, f.path);
      seen.add(key);
      versions.set(key, f.blobId); // the held-back token
      const entry = state.entries.get(key);
      if (entry === undefined || entry.version !== f.blobId || state.excluded.has(key)) refs.set(key, f);
    }
    return { refs, seen, versions };
  }

  /** Apply a compare: each side of a diff is judged against the project on its own path. */
  private diffed(project: string, head: ProjectHead, diffs: readonly Diff[], stored: ReadonlySet<string>) {
    const removed = new Set<string>();
    const refs = new Map<string, GitLabFile>();
    for (const d of diffs) {
      if ((d.deletedFile || d.renamedFile) && this.source.inScope(d.oldPath)) removed.add(s3KeyFor(project, d.oldPath));
      if (!d.deletedFile && this.source.inScope(d.newPath)) {
        refs.set(s3KeyFor(project, d.newPath), {
          repo: project, path: d.newPath, blobId: '', ref: head.branch, webUrl: head.webUrl, commit: head.sha,
        });
      }
    }
    // A compare lists paths only: no blob id is known before the file is read.
    const seen = new Set([...stored].filter((k) => !removed.has(k)));
    for (const k of refs.keys()) seen.add(k);
    return { refs, seen, versions: new Map<string, string>() };
  }

  async fetch(ref: GitLabFile): Promise<Document | null> {
    const doc = await this.source.readFile(ref);
    return doc === null ? null : documentFor(doc);
  }
}
