// Twin of test_project_isolation.py: per-project isolation, driven through `importBatch` (`support/runs.ts`
// `importAll`) on the shared engine. A GitLab project or Confluence space that cannot be listed keeps all its
// documents (no removal markers), is recorded `unreadable` in the sync state with its last good sync, and
// writes one `RAG_INGEST_PROJECT_STALE` log line (alarmed through a metric filter). The other projects sync
// and the run stays complete. The next run tries the project again; once it reads, the unreadable record
// goes. When every allowlisted project fails, the run still refuses the request.
// The retry count of the HTTP client (4 attempts) is in gitlab-client.test.ts. TestPartialLastCompleteSync
// commits through ticket 03's `DynamoSourceLock`; its `last_snapshot` test is source-lock.test.ts `TestHolder`.
import { beforeEach, describe, expect, it } from 'vitest';
import { DynamoSourceLock } from '../aws/source-lock.js';
import { ConfluenceAdapter } from '../core/confluence-adapter.js';
import { CONFLUENCE_SOURCE } from '../core/confluence-content.js';
import { ListingUnavailable } from '../core/engine-state.js';
import { GitLabAdapter } from '../core/gitlab-adapter.js';
import { GITLAB_SOURCE, s3KeyFor, inScope } from '../core/gitlab-content.js';
import type { GitLabFile, GitLabSource, ProjectHead } from '../core/gitlab-source.js';
import type { ImportResult } from '../core/engine-state.js';
import type { IndexRequest } from '../core/index-request.js';
import { FakeControlTable, quietLogs, seedLock } from './support/fake-control.js';
import { SourceUnavailable, importAll } from './support/runs.js';
import { FakeConfluence, WEB, blob, confluencePage } from './support/sources.js';
import { RecordingLogger, Store, checkpointText, storedState } from './support/stores.js';

const OK = 'team/ok', BROKEN = 'team/broken';
const OK_KEY = s3KeyFor(OK, 'a.md'), BROKEN_KEY = s3KeyFor(BROKEN, 'b.md');
const LAST_SNAPSHOT = '2026-11-17T03:00:00Z';

/** 2 projects; every request for a project in `failing` answers its HTTP status (after the client's retries). */
class TwoProjects implements GitLabSource {
  readonly projects = [OK, BROKEN];
  readonly headReads: string[] = [];
  constructor(private readonly files: Record<string, Record<string, string | Uint8Array>>, private readonly failing: Record<string, number> = {}) {}

  inScope(path: string): boolean {
    return inScope(path);
  }

  async head(project: string): Promise<ProjectHead> {
    this.headReads.push(project);
    const status = this.failing[project];
    if (status) throw new ListingUnavailable(`GitLab API ${status} for ${project}`);
    // The commit changes with the files, as in a real project; the compare answers null (tree walk).
    const sha = blob(Object.entries(this.files[project]!).map(([p, c]) => `${p}:${blob(c)}`).join(','));
    return { branch: 'main', sha, webUrl: WEB };
  }

  async compare(): Promise<null> {
    return null;
  }

  async listTree(project: string, head: ProjectHead): Promise<readonly GitLabFile[]> {
    return Object.entries(this.files[project]!).filter(([p]) => inScope(p)).map(([path, c]) => (
      { repo: project, path, blobId: blob(c), ref: head.branch, webUrl: WEB, commit: head.sha }
    ));
  }

  async readFile(file: GitLabFile) {
    const raw = this.files[file.repo]![file.path]!;
    const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
    const { readableText } = await import('../core/engine-state.js');
    const content = readableText(bytes, file.repo, file.path, blob(raw));
    return { path: file.path, repo: file.repo, commitSha: file.commit, content, url: `${WEB}/-/blob/main/${file.path}`, title: file.path, blobId: blob(raw) };
  }
}

async function gitlabRun(okFiles: Record<string, string | Uint8Array>, brokenFiles: Record<string, string | Uint8Array>, store: Store, failing?: number, lastSync = LAST_SNAPSHOT) {
  const source = new TwoProjects({ [OK]: okFiles, [BROKEN]: brokenFiles }, failing ? { [BROKEN]: failing } : {});
  const log = new RecordingLogger();
  const result = await importAll(new GitLabAdapter(source), store, { lastSync, log });
  return { result, source, log };
}

const state = (store: Store) => storedState(store, GITLAB_SOURCE);

async function bothSynced(): Promise<Store> {
  const store = new Store();
  await gitlabRun({ 'a.md': '# a v1' }, { 'b.md': '# b v1' }, store);
  return store;
}

describe('TestOneFailingProject', () => {
  let store: Store;
  beforeEach(async () => {
    store = await bothSynced();
  });

  it('the other projects sync and nothing in the failing one is marked removed', async () => {
    const { result, log } = await gitlabRun({ 'a.md': '# a v2' }, {}, store, 404);
    expect(store.text(OK_KEY)).toBe('# a v2\n'); // the healthy project syncs
    expect(store.text(BROKEN_KEY)).toBe('# b v1\n'); // the failing one keeps its documents
    expect(state(store).entries.has(BROKEN_KEY)).toBe(true); // and its stored state
    expect([result.markedRemoved, result.unreadable]).toEqual([0, 1]);
    expect(result.importComplete).toBe(true); // the run is still complete: the last complete sync advances
    expect(log.errors().filter((l) => l.startsWith('RAG_INGEST_PROJECT_STALE '))).toHaveLength(1);
    const payload = log.payload('RAG_INGEST_PROJECT_STALE');
    expect([payload.source, payload.projectOrSpace, payload.lastGoodSync]).toEqual(['gitlab', BROKEN, LAST_SNAPSHOT]);
  });

  it('the project is recorded stale with its last good sync', async () => {
    await gitlabRun({ 'a.md': '# a v1' }, {}, store, 404);
    const record = state(store).unreadable.get(BROKEN)!;
    expect([record.projectOrSpace, record.lastGoodSync]).toEqual([BROKEN, LAST_SNAPSHOT]);
    expect(record.reason).toContain('404');
  });

  it('the next run tries it again and keeps the first last good sync', async () => {
    await gitlabRun({ 'a.md': '# a v1' }, {}, store, 404);
    const { result, source } = await gitlabRun({ 'a.md': '# a v1' }, {}, store, 404, '2026-11-18T03:00:00Z');
    expect(source.headReads).toContain(BROKEN); // tried again
    expect(result.unreadable).toBe(1);
    expect(state(store).unreadable.get(BROKEN)!.lastGoodSync).toBe(LAST_SNAPSHOT);
    expect(store.text(BROKEN_KEY)).toBe('# b v1\n');
  });

  it('a repaired project syncs and leaves the stale record', async () => {
    await gitlabRun({ 'a.md': '# a v1' }, {}, store, 404);
    const { result } = await gitlabRun({ 'a.md': '# a v1' }, { 'b.md': '# b v2' }, store);
    expect(store.text(BROKEN_KEY)).toBe('# b v2\n');
    expect(result.unreadable).toBe(0);
    expect(state(store).unreadable.size).toBe(0);
    expect(checkpointText(store)).not.toContain('unreadable'); // absent when empty
  });

  it('a held back document in the failing project is kept', async () => {
    const fresh = new Store();
    await gitlabRun({ 'a.md': '# a' }, { 'b.md': new Uint8Array([0xff]) }, fresh);
    expect(state(fresh).excluded.has(BROKEN_KEY)).toBe(true);
    await gitlabRun({ 'a.md': '# a' }, {}, fresh, 404);
    expect(state(fresh).excluded.has(BROKEN_KEY)).toBe(true);
  });

  it('every project failing still fails closed', async () => {
    const source = new TwoProjects({ [OK]: {}, [BROKEN]: {} }, { [OK]: 404, [BROKEN]: 404 });
    await expect(importAll(new GitLabAdapter(source), store)).rejects.toBeInstanceOf(SourceUnavailable);
    expect(store.text(BROKEN_KEY)).toBe('# b v1\n');
  });
});

describe('TestOneFailingSpace', () => {
  // The same isolation for a Confluence space.
  it('a space that cannot be read keeps its pages and is stale', async () => {
    const store = new Store();
    const pages = () => ({ OK: [confluencePage('OK1', { space: 'OK' })], GONE: [confluencePage('GONE1', { space: 'GONE' })] });
    await importAll(new ConfluenceAdapter(new FakeConfluence(pages())), store, { lastSync: LAST_SNAPSHOT });
    const goneKey = 'confluence/GONE/GONE1.html';
    expect(store.has(goneKey)).toBe(true);
    const source = new FakeConfluence(pages());
    source.failing.add('GONE');
    const result = await importAll(new ConfluenceAdapter(source), store, { lastSync: LAST_SNAPSHOT });
    expect([result.markedRemoved, result.unreadable]).toEqual([0, 1]);
    expect(result.importComplete).toBe(true);
    expect(store.has(goneKey)).toBe(true);
    const stored = storedState(store, CONFLUENCE_SOURCE);
    expect(stored.unreadable.get('GONE')!.lastGoodSync).toBe(LAST_SNAPSHOT);
    expect(stored.entries.has(goneKey)).toBe(true);
  });
});

/** The indexing request ImportSource sends after this import (`index_request` in runs.py). */
const indexRequest = (result: ImportResult): IndexRequest => ({
  source: 'gitlab', importId: 'run-1', snapshotCapturedAt: '2026-11-18T03:00:00Z',
  importComplete: result.importComplete, partial: result.excluded > 0 || result.unreadable > 0,
});

describe('TestPartialLastCompleteSync', () => {
  // The commit path: `partial` is set while a project is unreadable and cleared after repair.
  async function commit(table: FakeControlTable, result: ImportResult, job: string) {
    await seedLock(table, 'gitlab', job);
    return new DynamoSourceLock(table, table.name).commit('gitlab', job, indexRequest(result), job);
  }

  it('partial is true with a stale project and cleared after repair', async () => {
    quietLogs();
    const table = new FakeControlTable();
    const store = await bothSynced();
    const failing = (await gitlabRun({ 'a.md': '# a' }, {}, store, 404)).result;
    expect((await commit(table, failing, 'JOB1')).partial).toBe(true);
    expect(table.get('source#gitlab')?.partial).toBe(true);
    const repaired = (await gitlabRun({ 'a.md': '# a' }, { 'b.md': '# b' }, store)).result;
    expect((await commit(table, repaired, 'JOB2')).partial).toBe(false);
    expect(table.get('source#gitlab')?.partial).toBe(false);
  });
});
