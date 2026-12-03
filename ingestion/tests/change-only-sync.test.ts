// Twin of test_change_only_sync.py: change-only sync, driven through `importBatch` (`support/runs.ts`
// `importAll`) on the shared engine.
// GitLab: the project's default branch and HEAD SHA are compared with the sync state. An unchanged project
// costs 2 API calls. A moved HEAD is diffed with a compare; a rename is judged on its old and new path
// separately. The tree is walked (and diffed by blob id) when there is no stored SHA, the default branch
// changed, compare fails, or the compare lists more than COMPARE_MAX_PATHS paths. The new SHA is stored only
// when every changed document was written or held back.
// Confluence: each space's current pages are listed without bodies. A page is fetched only when its version,
// space, parent or title changed; a move between configured spaces re-keys its object; a page id missing from
// every configured space is marked removed.
// TestGitLabClient runs the engine over the real HTTP client (request URLs, 404 and timeout fallbacks).
// TestConfluenceClient is `confluence-client.test.ts` `TestConfluenceClient` (same names, through the client).
import { beforeEach, describe, expect, it } from 'vitest';
import { ConfluenceAdapter } from '../core/confluence-adapter.js';
import { CONFLUENCE_SOURCE } from '../core/confluence-content.js';
import { emptyCheckpoint, type ImportCheckpoint } from '../core/engine-state.js';
import { COMPARE_MAX_PATHS, GITLAB_DIFF_FILES_LIMIT, GitLabAdapter } from '../core/gitlab-adapter.js';
import { GITLAB_SOURCE, s3KeyFor } from '../core/gitlab-content.js';
import type { Diff } from '../core/gitlab-source.js';
import { SourceUnavailable, importAll } from './support/runs.js';
import { FakeConfluence, FakeGitLabProject, PROJECT, blob, confluencePage as page, confluencePageKey as pageKey } from './support/sources.js';
import { GitLabHttpSource } from '../sources/gitlab-client.js';
import { noWaitRetry } from './support/fake-http.js';
import { GitLabApi } from './support/gitlab-api.js';
import { Store, storedState } from './support/stores.js';

const key = (path: string): string => s3KeyFor(PROJECT, path);
const changed = (path: string): Diff => ({ oldPath: path, newPath: path, renamedFile: false, deletedFile: false });
const deleted = (path: string): Diff => ({ ...changed(path), deletedFile: true });
const renamed = (oldPath: string, newPath: string): Diff => ({ oldPath, newPath, renamedFile: true, deletedFile: false });
const sync = (source: FakeGitLabProject, store: Store) => importAll(new GitLabAdapter(source), store);
const cursor = (store: Store) => storedState(store, GITLAB_SOURCE).cursors.get(key(''));
const sorted = (values: Iterable<string>) => [...values].sort();

describe('TestGitLabChangeOnly', () => {
  let store: Store, gitlab: FakeGitLabProject;
  beforeEach(async () => {
    store = new Store();
    gitlab = new FakeGitLabProject({ 'a.md': '# a', 'b.md': '# b', 'c.md': '# c' });
    await sync(gitlab, store); // first run: no stored SHA, so the tree is walked
    gitlab.calls = [];
  });

  it('the first run walks the tree and stores the branch and sha', () => {
    expect(cursor(store)).toEqual({ defaultBranch: 'main', sha: 's1' });
    expect(store.has(key('a.md'))).toBe(true);
  });

  it('an unchanged project reads only its head', async () => {
    store.puts.length = 0;
    const result = await sync(gitlab, store);
    expect(gitlab.calls).toEqual(['head']); // no compare, no tree, no download
    expect([store.puts, store.deletes]).toEqual([[], []]); // not even the state
    expect(result.importComplete).toBe(true);
  });

  it('a push that edits deletes and renames fetches 2 files and removal markers 2', async () => {
    gitlab.push('s2', [changed('a.md'), deleted('b.md'), renamed('c.md', 'd.md')], { 'a.md': '# a v2', 'd.md': '# c' });
    const result = await sync(gitlab, store);
    expect(gitlab.calls).toContain('compare:s1:s2');
    expect(gitlab.calls).not.toContain('tree');
    expect(sorted(gitlab.reads)).toEqual(['a.md', 'd.md']);
    expect(result.markedRemoved).toBe(2);
    expect(sorted(store.keysEndingWith('.md'))).toEqual([key('a.md'), key('d.md')]);
    expect(store.text(key('a.md'))).toBe('# a v2\n');
    expect(cursor(store)!.sha).toBe('s2');
  });

  it('a renamed default branch walks the tree', async () => {
    gitlab.branch = 'trunk';
    gitlab.sha = 's2';
    gitlab.diffs = []; // would report nothing; it must not be asked
    await sync(gitlab, store);
    expect(gitlab.calls).toContain('tree');
    expect(gitlab.compares).toEqual([]);
    expect(cursor(store)).toEqual({ defaultBranch: 'trunk', sha: 's2' });
  });

  it('a failed compare walks the tree and fetches only changed blobs', async () => {
    gitlab.push('s2', null, { 'a.md': '# a v2', 'b.md': '# b' }); // c.md deleted
    const result = await sync(gitlab, store);
    expect(gitlab.calls).toContain('tree');
    expect(gitlab.reads).toEqual(['a.md']); // b.md's blob is unchanged
    expect(result.markedRemoved).toBe(1);
    expect(store.has(key('c.md'))).toBe(false);
  });

  it('a missing stored sha walks the tree', async () => {
    gitlab.diffs = [];
    await sync(gitlab, new Store());
    expect(gitlab.calls).toContain('tree');
    expect(sorted(gitlab.reads)).toEqual(['a.md', 'b.md', 'c.md']);
  });

  it('an unread file keeps the old sha so the next run retries', async () => {
    gitlab.push('s2', [changed('a.md')], { 'a.md': '# a v2', 'b.md': '# b', 'c.md': '# c' });
    gitlab.unreadable = new Set(['a.md']);
    const result = await sync(gitlab, store);
    expect(result.importComplete).toBe(false);
    expect(cursor(store)!.sha).toBe('s1');
    expect(store.text(key('a.md'))).toBe('# a\n'); // kept
    gitlab.unreadable = new Set();
    gitlab.push('s3', [changed('a.md')], { 'a.md': '# a v2', 'b.md': '# b', 'c.md': '# c' });
    await sync(gitlab, store);
    expect(gitlab.calls).toContain('compare:s1:s3');
    expect(store.text(key('a.md'))).toBe('# a v2\n');
    expect(cursor(store)!.sha).toBe('s3');
  });

  it('a held back file advances the sha and stays held back while untouched', async () => {
    const bad = new Uint8Array([0xff]);
    gitlab.push('s2', [changed('bad.md')], { ...gitlab.files, 'bad.md': bad });
    let result = await sync(gitlab, store);
    expect([result.excluded, result.importComplete]).toEqual([1, true]);
    expect(cursor(store)!.sha).toBe('s2');
    expect(storedState(store, GITLAB_SOURCE).excluded.get(key('bad.md'))!.version).toBe(blob(bad));
    gitlab.calls = [];
    gitlab.push('s3', [changed('a.md')], { ...gitlab.files, 'a.md': '# a v2' });
    result = await sync(gitlab, store);
    expect(gitlab.reads).toEqual(['a.md']);
    expect(result.excluded).toBe(1);
    // A later walk skips it too: its blob id is unchanged.
    gitlab.calls = [];
    gitlab.push('s4', null, gitlab.files);
    await sync(gitlab, store);
    expect(gitlab.reads).toEqual([]);
  });
});

describe('TestCompareSizeCap', () => {
  // A compare reports paths without blob ids, so a project or space resumed after a timeout would fetch the
  // same paths again forever. Over the cap, the adapter walks the tree instead (blob ids).
  async function list(changedPaths: number) {
    const gitlab = new FakeGitLabProject({ 'f0.md': '# f0' });
    gitlab.push('s2', Array.from({ length: changedPaths }, (_, i) => changed(`f${i}.md`)), gitlab.files);
    const prior: ImportCheckpoint = { ...emptyCheckpoint(), cursors: new Map([[key(''), { defaultBranch: 'main', sha: 's1' }]]) };
    const listed = await new GitLabAdapter(gitlab).listDocuments(prior, PROJECT, null, () => false);
    return { changes: listed.changes!, gitlab };
  }

  it('a compare at the cap is used', async () => {
    const { changes, gitlab } = await list(COMPARE_MAX_PATHS);
    expect(gitlab.calls).not.toContain('tree');
    expect(changes.refs.size).toBe(COMPARE_MAX_PATHS);
  });

  it('a compare over the cap walks the tree', async () => {
    const { changes, gitlab } = await list(COMPARE_MAX_PATHS + 1);
    expect(gitlab.calls).toContain('tree');
    expect([...changes.refs.keys()]).toEqual([key('f0.md')]);
  });

  it('the cap stays below the gitlab diff file limit', () => {
    // Over the GitLab limit, a cut compare list could hide a deletion.
    expect(COMPARE_MAX_PATHS).toBeLessThan(GITLAB_DIFF_FILES_LIMIT);
  });
});

describe('TestGitLabScope', () => {
  // Only `.md` files; a rename is judged on each path separately.
  let store: Store, gitlab: FakeGitLabProject;
  beforeEach(async () => {
    store = new Store();
    gitlab = new FakeGitLabProject({ 'docs/a.md': '# a', 'docs/s.txt': 's', 'docs/img.png': 'png' });
    await sync(gitlab, store);
    gitlab.calls = [];
  });

  const push = (diffs: Diff[], files: Record<string, string>) => {
    gitlab.push('s2', diffs, files);
    return sync(gitlab, store);
  };

  it('non md changes fetch nothing', async () => {
    const result = await push(
      [changed('docs/img.png'), changed('docs/s.txt'), changed('docs/notes.markdown')],
      { 'docs/a.md': '# a', 'docs/s.txt': 's2', 'docs/img.png': 'png2', 'docs/notes.markdown': '# n' },
    );
    expect(gitlab.reads).toEqual([]);
    expect(result.markedRemoved).toBe(0);
    expect(cursor(store)!.sha).toBe('s2');
  });

  it('a rename to an md name fetches the new path', async () => {
    const result = await push([renamed('docs/s.txt', 'docs/s.md')], { 'docs/a.md': '# a', 'docs/s.md': '# s' });
    expect(gitlab.reads).toEqual(['docs/s.md']);
    expect(result.markedRemoved).toBe(0);
    expect(store.has(key('docs/s.md'))).toBe(true);
  });

  it('a rename marks the old path removed and fetches the new', async () => {
    const result = await push([renamed('docs/a.md', 'docs/b.md')], { 'docs/b.md': '# a' });
    expect(gitlab.reads).toEqual(['docs/b.md']);
    expect(result.markedRemoved).toBe(1);
    expect(store.has(key('docs/a.md'))).toBe(false);
    expect(store.has(key('docs/b.md'))).toBe(true);
  });

  it('a rename to a non md name marks the document removed', async () => {
    const result = await push([renamed('docs/a.md', 'docs/a.txt')], { 'docs/a.txt': '# a' });
    expect([gitlab.reads, result.markedRemoved]).toEqual([[], 1]);
  });
});

describe('TestConfluenceChangeOnly', () => {
  let store: Store, source: FakeConfluence;
  const confluenceSync = (s: FakeConfluence, st: Store) => importAll(new ConfluenceAdapter(s), st);
  const ids = (...values: string[]) => values.map((v) => page(v));
  beforeEach(async () => {
    store = new Store();
    source = new FakeConfluence({ ENG: ids(...'12345'), OPS: [] });
    await confluenceSync(source, store);
    source.reads = [];
  });

  it('only pages with a higher version or a changed parent or title are fetched', async () => {
    source.pages = { ENG: [page('1', { version: 2 }), page('2', { parent: 'p9' }), page('3', { title: 'New' }), page('4'), page('5')] };
    const result = await confluenceSync(source, store);
    expect(source.reads).toEqual(['1', '2', '3']);
    expect(result.markedRemoved).toBe(0);
  });

  it('an unchanged space fetches nothing and rewrites nothing', async () => {
    store.puts.length = 0;
    await confluenceSync(source, store);
    expect([source.reads, store.puts]).toEqual([[], []]);
  });

  it('a new version with the same body rewrites only the metadata file', async () => {
    // The page was labelled deprecated with no body edit: the body bytes are unchanged, so it is not
    // re-embedded, but the metadata file carries the new flag.
    store.puts.length = 0;
    source.pages.ENG![0] = page('1', { version: 2, body: '<p>1 v1</p>', deprecated: true });
    const result = await confluenceSync(source, store);
    expect(store.puts).not.toContain(pageKey('ENG', '1'));
    expect(store.puts).toContain(`${pageKey('ENG', '1')}.metadata.json`);
    expect(store.text(`${pageKey('ENG', '1')}.metadata.json`)).toContain('"booleanValue":true');
    expect(result.written).toBe(0);
  });

  it('a page moved between configured spaces ends up under its new key only', async () => {
    source.pages = { ENG: ids(...'1234'), OPS: [page('5', { space: 'OPS' })] };
    const result = await confluenceSync(source, store);
    expect(source.reads).toEqual(['5']);
    expect(result.markedRemoved).toBe(1);
    expect(store.has(pageKey('OPS', '5'))).toBe(true);
    expect(store.has(pageKey('ENG', '5'))).toBe(false);
    expect(store.has(`${pageKey('ENG', '5')}.metadata.json`)).toBe(false);
  });

  it('a page id missing from every configured space is marked removed', async () => {
    source.pages = { ENG: ids(...'1234') };
    const result = await confluenceSync(source, store);
    expect([source.reads, result.markedRemoved]).toEqual([[], 1]);
    expect(store.has(pageKey('ENG', '5'))).toBe(false);
    expect(store.has(`${pageKey('ENG', '5')}.metadata.json`)).toBe(false);
  });

  it('every space failing fails closed and deletes nothing', async () => {
    source.failing = new Set(['ENG', 'OPS']);
    await expect(confluenceSync(source, store)).rejects.toBeInstanceOf(SourceUnavailable);
    expect(store.has(pageKey('ENG', '1'))).toBe(true);
    expect(store.deletes).toEqual([]);
  });

  it('the space id is resolved once and kept in the sync state', async () => {
    expect(sorted(source.idLookups)).toEqual(['ENG', 'OPS']);
    await confluenceSync(source, store);
    expect(sorted(source.idLookups)).toEqual(['ENG', 'OPS']);
    expect(storedState(store, CONFLUENCE_SOURCE).cursors.get('confluence/ENG/')).toEqual({ spaceId: 'id-ENG' });
  });

  it('the sync state keeps version parent and title per page', () => {
    const entry = storedState(store, CONFLUENCE_SOURCE).entries.get(pageKey('ENG', '1'))!;
    expect([entry.version, entry.parent, entry.label]).toEqual(['1', 'p0', 'Page 1']);
  });
});

// --- The HTTP client: request shapes and the fallback triggers ---------------------------------------
const diffEntry = (path: string) => ({ old_path: path, new_path: path, new_file: false, renamed_file: false, deleted_file: false });

describe('TestGitLabClient', () => {
  let httpStore: Store, api: GitLabApi;
  const httpSync = () => importAll(new GitLabAdapter(new GitLabHttpSource({
    baseUrl: 'https://gitlab.example.com', token: 'tok', allowedProjects: Object.keys(api.projects), retry: noWaitRetry(), fetch: api.fetch,
  })), httpStore);

  beforeEach(async () => {
    httpStore = new Store();
    api = new GitLabApi({ [PROJECT]: { 'a.md': '# a', 'b.md': '# b' } }, { branch: 'release/1.0', sha: 's1' });
    await httpSync();
    api.urls.length = 0;
  });

  it('an unchanged project costs exactly 2 api calls and no download', async () => {
    await httpSync();
    expect(api.kinds()).toEqual(['project', 'branches']);
    // The branch name is URL-encoded as one path segment.
    expect(api.urls[1]!.endsWith(`/projects/${encodeURIComponent(PROJECT)}/repository/branches/release%2F1.0`)).toBe(true);
  });

  it('compare is asked from the stored sha to head with straight true', async () => {
    api.options.sha = 's2';
    api.projects[PROJECT]!['a.md'] = '# a v2';
    api.options.compare = { diffs: [diffEntry('a.md')], compare_timeout: false };
    await httpSync();
    const compare = new URL(api.urls.find((u) => u.includes('/repository/compare'))!);
    expect(Object.fromEntries(compare.searchParams)).toEqual({ from: 's1', to: 's2', straight: 'true' });
    expect(api.kinds()).toEqual(['project', 'branches', 'compare', 'files']);
    expect(api.urls.find((u) => u.includes('/repository/files/'))).toContain('ref=s2'); // read at HEAD
    expect(httpStore.text(key('a.md'))).toBe('# a v2\n');
  });

  it('a 404 compare walks the tree', async () => {
    api.options.sha = 's2';
    api.options.compare = 404;
    await httpSync();
    expect(api.kinds()).toEqual(['project', 'branches', 'compare', 'tree']); // blobs unchanged
  });

  it('compare timeout walks the tree', async () => {
    api.options.sha = 's2';
    api.projects[PROJECT]!['b.md'] = '# b v2';
    api.options.compare = { diffs: [], compare_timeout: true }; // the diffs may be incomplete
    await httpSync();
    expect(api.kinds()).toEqual(['project', 'branches', 'compare', 'tree', 'files']);
    expect(httpStore.text(key('b.md'))).toBe('# b v2\n');
  });

  it('a compare at the gitlab diff file limit without the flag walks the tree', async () => {
    // GitLab may cut the diffs list at its file limit; a deleted file past the cut would stay indexed.
    api.options.sha = 's2';
    delete api.projects[PROJECT]!['b.md']; // b.md is deleted; the cut list does not show it
    const diffs = Array.from({ length: GITLAB_DIFF_FILES_LIMIT }, (_, i) => diffEntry(`n${i}.txt`));
    api.options.compare = { diffs, compare_timeout: false };
    await httpSync();
    expect(api.kinds()).toEqual(['project', 'branches', 'compare', 'tree']);
    expect(httpStore.has(key('b.md'))).toBe(false);
  });
});
