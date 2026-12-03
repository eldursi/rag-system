// Fake sources: a minimal engine adapter, GitLab and Confluence source fakes, and record builders. The
// TypeScript twin of sources.py (the fake GitLab REST API behind the HTTP client is gitlab-api.ts, part B).
import { createHash } from 'node:crypto';
import type { ConfluencePage } from '../../core/confluence-content.js';
import type { Changes, Document, ImportCheckpoint } from '../../core/engine-state.js';
import { ListingUnavailable, readableText } from '../../core/engine-state.js';
import type { Listed, Listing, SourceAdapter } from '../../core/engine-run.js';
import { contentSha } from '../../core/formats.js';
import { GitLabAdapter } from '../../core/gitlab-adapter.js';
import { inScope, parseFrontMatter, titleFor, type SourceDoc } from '../../core/gitlab-content.js';
import type { ConfluenceSource, PageSummary } from '../../core/confluence-source.js';
import type { Diff, GitLabFile, GitLabSource, ProjectHead } from '../../core/gitlab-source.js';

export { confluencePage, gitlabDoc } from './docs.js';

const doc = (key: string, body: string, metadataJson: string): Document => ({
  key, body, metadataJson, version: '', label: '', parent: '', projectOrSpace: '', path: '',
});

// --- A minimal adapter: the engine contract without a real source ---------------------------------------
export interface FakeAdapterOptions {
  readonly unreadable?: Iterable<string>;
  readonly failListing?: boolean;
  /** Maps a key to the metadata file text it returns instead of the default. */
  readonly metadata?: Readonly<Record<string, string>>;
}

/** Lists `docs` (key to body) in project or space `x` and fetches them; `unreadable` keys fetch as null. */
export class FakeAdapter implements SourceAdapter<string> {
  readonly name = 'fake';
  readonly checkpointPrefix = 'ingestion-state/fake/';
  readonly keyPrefix = 'x/';
  readonly projectsOrSpaces = ['x'];
  readonly cursorFields: readonly string[] = [];
  readonly optionalCursorFields: readonly string[] = [];
  readonly unreadable: Set<string>;
  readonly metadata: Readonly<Record<string, string>>;
  readonly failListing: boolean;
  fetched: string[] = [];
  seenState: ImportCheckpoint | null = null;

  constructor(readonly docs: Readonly<Record<string, string>>, options: FakeAdapterOptions = {}) {
    this.unreadable = new Set(options.unreadable ?? []);
    this.metadata = options.metadata ?? {};
    this.failListing = options.failListing ?? false;
  }

  documentPrefix(projectOrSpace: string): string {
    return `${projectOrSpace}/`;
  }

  async listDocuments(state: ImportCheckpoint): Promise<Listed<string>> {
    this.seenState = state;
    if (this.failListing) throw new Error('listing failed');
    const keys = Object.keys(this.docs);
    return { changes: { refs: new Map(keys.map((k) => [k, k])), seenKeys: new Set(keys) }, listing: null, waitSeconds: 0 };
  }

  async fetch(ref: string): Promise<Document | null> {
    this.fetched.push(ref);
    if (this.unreadable.has(ref)) return null;
    return doc(ref, this.docs[ref]!, this.metadata[ref] ?? `{"t":"${ref}"}`);
  }
}

/**
 * Lists `docs` (key to body) in projects or spaces `x` and `y`; each listed one stores the cursor
 * `{v: version}`. A project or space in `unreadableScopes` throws `ListingUnavailable`.
 */
export class TwoScopeAdapter implements SourceAdapter<string> {
  readonly name = 'fake2';
  readonly checkpointPrefix = 'ingestion-state/fake2/';
  readonly keyPrefix = '';
  readonly projectsOrSpaces = ['x', 'y'];
  readonly cursorFields = ['v'];
  readonly optionalCursorFields: readonly string[] = [];
  private readonly unreadableScopes: Set<string>;

  constructor(private readonly docs: Readonly<Record<string, string>>, private readonly version = '1', unreadableScopes: Iterable<string> = []) {
    this.unreadableScopes = new Set(unreadableScopes);
  }

  documentPrefix(projectOrSpace: string): string {
    return `${projectOrSpace}/`;
  }

  async listDocuments(_state: ImportCheckpoint, projectOrSpace: string): Promise<Listed<string>> {
    if (this.unreadableScopes.has(projectOrSpace)) throw new ListingUnavailable(`${projectOrSpace} answered 503`);
    const prefix = this.documentPrefix(projectOrSpace);
    const keys = Object.keys(this.docs).filter((k) => k.startsWith(prefix));
    const changes: Changes<string> = {
      refs: new Map(keys.map((k) => [k, k])), seenKeys: new Set(keys), cursors: new Map([[prefix, { v: this.version }]]),
    };
    return { changes, listing: null, waitSeconds: 0 };
  }

  async fetch(ref: string): Promise<Document | null> {
    return doc(ref, this.docs[ref]!, `{"t":"${ref}"}`);
  }
}

// --- GitLab ----------------------------------------------------------------------------------------
/** The fake blob id covers everything a real file holds, so any change to the doc is a new blob. */
const docBlob = (d: SourceDoc): string => contentSha(JSON.stringify([d.content, d.title, d.identifiers ?? []]));

/**
 * A GitLabSource with 1 project per repo of `docs`. The HEAD SHA is derived from the project's files and
 * compare always fails, so a moved HEAD walks the tree and fetches only the files whose blob id changed. A
 * key in `unread` is listed in the tree but reads as null.
 */
export class FakeGitLab implements GitLabSource {
  readonly projects: readonly string[];
  readonly reads: string[] = [];
  private readonly unreadPaths: [string, string][];

  constructor(private readonly docs: readonly SourceDoc[], unread: readonly string[] = []) {
    // Split back into repo and path: any split recomposes to the same key.
    this.unreadPaths = unread.map((key) => {
      const parts = key.split('/');
      return [parts[1]!, parts.slice(2).join('/')];
    });
    this.projects = [...new Set([...docs.map((d) => d.repo), ...this.unreadPaths.map(([repo]) => repo)])].sort();
  }

  private blobs(project: string): Map<string, string> {
    const blobs = new Map(this.docs.filter((d) => d.repo === project).map((d) => [d.path, docBlob(d)]));
    for (const [repo, path] of this.unreadPaths) if (repo === project) blobs.set(path, 'unread');
    return blobs;
  }

  inScope(path: string): boolean {
    return inScope(path);
  }

  async head(project: string): Promise<ProjectHead> {
    return { branch: 'main', sha: contentSha(JSON.stringify([...this.blobs(project)].sort())), webUrl: '' };
  }

  async compare(): Promise<null> {
    return null;
  }

  async listTree(project: string, head: ProjectHead): Promise<readonly GitLabFile[]> {
    return [...this.blobs(project)].filter(([path]) => this.inScope(path)).map(([path, blobId]) => (
      { repo: project, path, blobId, ref: head.branch, webUrl: '', commit: head.sha }
    ));
  }

  async readFile(file: GitLabFile): Promise<SourceDoc | null> {
    this.reads.push(file.path);
    const found = this.docs.find((d) => d.repo === file.repo && d.path === file.path);
    return found === undefined ? null : { ...found, blobId: docBlob(found) };
  }
}

export const PROJECT = 'team/docs';
export const WEB = `https://gitlab.example.com/${PROJECT}`;

/** A content-derived blob id, like git's. */
export const blob = (raw: string | Uint8Array): string => createHash('sha256').update(raw).digest('hex');

/**
 * A GitLabSource for 1 project (`PROJECT`): `files` is the tree at HEAD (path to text or bytes), `diffs`
 * what compare reports (null: compare failed or timed out, so the adapter walks the tree). `push` moves
 * HEAD. `calls` records "head", "tree", "compare:<from>:<to>" and "read:<path>".
 */
export class FakeGitLabProject implements GitLabSource {
  readonly projects = [PROJECT];
  branch = 'main';
  sha = 's1';
  files: Record<string, string | Uint8Array>;
  diffs: readonly Diff[] | null = null;
  unreadable = new Set<string>();
  calls: string[] = [];

  constructor(files: Record<string, string | Uint8Array>) {
    this.files = { ...files };
  }

  push(sha: string, diffs: readonly Diff[] | null, files: Record<string, string | Uint8Array>): void {
    this.sha = sha;
    this.diffs = diffs;
    this.files = { ...files };
  }

  inScope(path: string): boolean {
    return inScope(path);
  }

  async head(): Promise<ProjectHead> {
    this.calls.push('head');
    return { branch: this.branch, sha: this.sha, webUrl: WEB };
  }

  async compare(_project: string, fromSha: string, toSha: string): Promise<readonly Diff[] | null> {
    this.calls.push(`compare:${fromSha}:${toSha}`);
    return this.diffs;
  }

  async listTree(project: string, head: ProjectHead): Promise<readonly GitLabFile[]> {
    this.calls.push('tree');
    return Object.entries(this.files).filter(([p]) => this.inScope(p)).map(([path, c]) => (
      { repo: project, path, blobId: blob(c), ref: head.branch, webUrl: WEB, commit: head.sha }
    ));
  }

  async readFile(file: GitLabFile): Promise<SourceDoc | null> {
    this.calls.push(`read:${file.path}`);
    const raw = this.files[file.path]!;
    if (this.unreadable.has(file.path)) return null;
    const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
    const text = readableText(bytes, file.repo, file.path, blob(raw));
    return {
      path: file.path, repo: file.repo, commitSha: file.commit, content: text, url: `${WEB}/-/blob/main/${file.path}`,
      title: titleFor(parseFrontMatter(text).meta, parseFrontMatter(text).body, file.path), blobId: blob(raw),
    };
  }

  get reads(): string[] {
    return this.calls.filter((c) => c.startsWith('read:')).map((c) => c.slice('read:'.length));
  }

  get compares(): string[] {
    return this.calls.filter((c) => c.startsWith('compare:'));
  }
}

/** The listing a full read gave: the docs read, the keys proved to exist, and the unread keys. */
export interface FullListing {
  readonly docs: readonly SourceDoc[];
  readonly seenKeys: ReadonlySet<string>;
  readonly incompleteKeys: ReadonlySet<string>;
}

/**
 * List every project of a source from an empty sync state (a full tree walk) through the GitLab adapter,
 * then read every listed file. A project that cannot be listed throws `ListingUnavailable`.
 */
export async function readListing(source: GitLabSource): Promise<FullListing> {
  const adapter = new GitLabAdapter(source);
  const empty: ImportCheckpoint = { entries: new Map(), excluded: new Map(), unreadable: new Map(), cursors: new Map() };
  const listed: Changes<GitLabFile>[] = [];
  for (const project of adapter.projectsOrSpaces) {
    listed.push((await adapter.listDocuments(empty, project, null as Listing | null, () => false)).changes!);
  }
  const docs: SourceDoc[] = [];
  const incomplete = new Set<string>();
  for (const changes of listed) {
    for (const [key, f] of changes.refs) {
      const read = await source.readFile(f);
      if (read === null) incomplete.add(key);
      else docs.push(read);
    }
  }
  return { docs, seenKeys: new Set(listed.flatMap((c) => [...c.seenKeys])), incompleteKeys: incomplete };
}

// --- Confluence ------------------------------------------------------------------------------------
export const confluencePageKey = (space: string, pageId: string | number): string => `confluence/${space}/${pageId}.html`;

const summary = (p: ConfluencePage): PageSummary => (
  { space: p.space, pageId: p.pageId, version: p.version, parentId: p.parentId ?? '', title: p.title, deprecated: p.deprecated ?? false }
);

/**
 * A ConfluenceSource: `pages` maps a space key to its current pages; the listing reports each page without
 * its body. `spaces` defaults to the keys of `pages`. A space in `failing` cannot be listed; a page id in
 * `unread` reads as null; reading page `killAt` throws (the Lambda dies there).
 */
export class FakeConfluence implements ConfluenceSource {
  readonly spaces: readonly string[];
  readonly killAt: string | null;
  failing = new Set<string>();
  unread = new Set<string>();
  reads: string[] = [];
  idLookups: string[] = [];

  constructor(public pages: Record<string, ConfluencePage[]>, spaces?: readonly string[], killAt?: number | string) {
    this.spaces = spaces ?? Object.keys(pages).sort();
    this.killAt = killAt === undefined ? null : String(killAt);
  }

  async spaceId(space: string): Promise<string> {
    this.idLookups.push(space);
    return `id-${space}`;
  }

  async listSpace(space: string): Promise<readonly PageSummary[]> {
    if (this.failing.has(space)) throw new ListingUnavailable('Confluence API 503');
    return (this.pages[space] ?? []).map(summary);
  }

  async readPage(page: PageSummary): Promise<ConfluencePage | null> {
    if (page.pageId === this.killAt) throw new Error('the Lambda timed out here');
    this.reads.push(page.pageId);
    if (this.unread.has(page.pageId)) return null;
    return this.pages[page.space]!.find((p) => p.pageId === page.pageId)!;
  }
}
