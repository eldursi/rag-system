// Twin of test_resumable_listing.py. Spec 3.1 `continuation`: a listing longer than 1 Lambda call finishes
// over several calls. Without it, every call listed its project or space from the first page, so a tree or
// space that took longer than 1 call to list could never finish, and a long `Retry-After` mid-listing threw
// the pages away. Now a paused listing is saved (`listingKey`) and resumes at its next page; a finished
// listing is reused by later calls of the same project or space and deleted when it is done. Each page is
// requested once. A paused listing marks nothing removed (F9).
import { describe, expect, it } from 'vitest';
import { ConfluenceAdapter } from '../core/confluence-adapter.js';
import type { PageSummary } from '../core/confluence-source.js';
import { listingKey } from '../core/engine-state.js';
import { GitLabAdapter } from '../core/gitlab-adapter.js';
import type { Diff, GitLabFile, ProjectHead } from '../core/gitlab-source.js';
import { WaitRequired } from '../core/retry.js';
import { TIME_MARGIN_MS, importCall, type ImportCallOptions, type LambdaCall, type WorkerResult } from '../core/import-worker.js';
import { HeldLock } from './support/calls.js';
import { FakeConfluence, FakeGitLabProject, PROJECT, confluencePage } from './support/sources.js';
import { RecordingLogger, SingleCheckpoint, Store } from './support/stores.js';

const PAGE = 2; // tree entries per page

/** The fake project's tree served in pages of `PAGE`; `waitAt` answers 1 page with a long Retry-After. */
class PagedGitLab extends FakeGitLabProject {
  pages: string[] = [];
  constructor(files: Record<string, string>, private waitAt: string | null = null) {
    super(files);
  }

  async listTreePage(project: string, head: ProjectHead, page: string): Promise<readonly [readonly GitLabFile[], string]> {
    if (page === this.waitAt) {
      this.waitAt = null;
      throw new WaitRequired(900);
    }
    this.pages.push(page);
    const files = await this.listTree(project, head);
    const start = (Number(page) - 1) * PAGE;
    return [files.slice(start, start + PAGE), start + PAGE < files.length ? String(Number(page) + 1) : ''];
  }
}

class PagedConfluence extends FakeConfluence {
  cursors: (string | null)[] = [];

  async listSpacePage(space: string, spaceId: string, url: string | null): Promise<readonly [readonly PageSummary[], string | null]> {
    this.cursors.push(url);
    const whole = await this.listSpace(space);
    const start = Number(url ?? 0);
    void spaceId;
    return [whole.slice(start, start + PAGE), start + PAGE < whole.length ? String(start + PAGE) : null];
  }

  async deprecatedIds(space: string): Promise<ReadonlySet<string>> {
    return new Set((await this.listSpace(space)).filter((p) => p.deprecated).map((p) => p.pageId));
  }
}

/** A checkpoint store of several scopes that conditions every write on the ETag. */
class Checkpoints extends SingleCheckpoint {}

/** 1 Lambda call that reaches its time margin after `checks` margin checks. */
class CallWithChecks implements LambdaCall {
  private left: number;
  constructor(readonly awsRequestId: string, checks = 1) {
    this.left = checks;
  }

  getRemainingTimeInMillis(): number {
    this.left -= 1;
    return this.left >= 0 ? TIME_MARGIN_MS + 1 : TIME_MARGIN_MS;
  }
}

const options = (): ImportCallOptions => ({ log: new RecordingLogger() });

async function runCalls(adapter: GitLabAdapter | ConfluenceAdapter, store: Store, checkpoints: Checkpoints, source: string, scope: string, checks = 1, limit = 40) {
  const statuses: string[] = [];
  for (let n = 0; n < limit; n++) {
    const out: WorkerResult = await importCall({ source, projectOrSpace: scope, owner: 'import#run' }, new CallWithChecks(`c${n}`, checks), source,
      { adapter: adapter as never, store }, new HeldLock('import#run'), checkpoints, options());
    statuses.push(out.status);
    if (out.status === 'complete' || out.status === 'failed') return { statuses, out };
  }
  throw new Error(`no final status after ${limit} calls: ${statuses}`);
}

const FILES = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`doc-${i}.md`, `# ${i}`])); // 5 tree pages

describe('TestGitLabTreeContinuation', () => {
  it('a tree longer than 1 call finishes and each page is read once', async () => {
    const source = new PagedGitLab(FILES), store = new Store(), checkpoints = new Checkpoints();
    const { statuses, out } = await runCalls(new GitLabAdapter(source), store, checkpoints, 'gitlab', PROJECT);
    expect(statuses).toEqual([...Array(4).fill('more'), 'complete']); // 1 page per call, then the fetch
    expect(out).toEqual({ status: 'complete', partial: false });
    expect(source.pages).toEqual(['1', '2', '3', '4', '5']);
    expect(store.keysEndingWith('.md')).toHaveLength(9);
    expect(store.has(listingKey(new GitLabAdapter(source), PROJECT))).toBe(false); // spent
  });

  it('a long retry after mid listing keeps the pages read', async () => {
    const source = new PagedGitLab(FILES, '3'), store = new Store(), checkpoints = new Checkpoints();
    const { statuses } = await runCalls(new GitLabAdapter(source), store, checkpoints, 'gitlab', PROJECT, 100);
    expect(statuses).toEqual(['retry', 'complete']);
    expect(source.pages).toEqual(['1', '2', '3', '4', '5']); // pages 1 and 2 are not read again
  });

  it('later calls of the scope reuse the finished listing', async () => {
    const files = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`doc-${i}.md`, `# ${i}`])); // 30 pages, 60 documents: 3 checkpoints
    const source = new PagedGitLab(files), store = new Store(), checkpoints = new Checkpoints();
    const { statuses } = await runCalls(new GitLabAdapter(source), store, checkpoints, 'gitlab', PROJECT, 30);
    expect(statuses.filter((s) => s === 'more').length).toBeGreaterThan(0);
    expect(source.pages).toHaveLength(30); // listed once, although several calls fetched
  });

  it('f9 a paused listing marks nothing removed', async () => {
    const source = new PagedGitLab({ ...FILES, 'gone.md': '# gone' }), store = new Store(), checkpoints = new Checkpoints();
    await runCalls(new GitLabAdapter(source), store, checkpoints, 'gitlab', PROJECT, 100);
    const gone = 'gitlab/team/docs/gone.md';
    expect(store.has(gone)).toBe(true);
    source.push('s2', null, FILES); // gone.md deleted at the source; the tree is walked again
    const adapter = new GitLabAdapter(source);
    const out = await importCall({ source: 'gitlab', projectOrSpace: PROJECT, owner: 'import#run' }, new CallWithChecks('p', 1), 'gitlab',
      { adapter, store }, new HeldLock('import#run'), checkpoints, options());
    expect(out.status).toBe('more'); // paused mid-listing
    expect(store.has(gone)).toBe(true); // not marked removed while the listing is unfinished
    await runCalls(adapter, store, checkpoints, 'gitlab', PROJECT);
    expect(store.has(gone)).toBe(false); // removed once the listing finished
  });
});

describe('TestCompareLargerThan1Call', () => {
  it('a paused compare resumes as a tree walk and reads each changed file once', async () => {
    const v1 = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`doc-${i}.md`, `# ${i}`]));
    const source = new PagedGitLab(v1), store = new Store(), checkpoints = new Checkpoints();
    await runCalls(new GitLabAdapter(source), store, checkpoints, 'gitlab', PROJECT, 100);
    const v2 = Object.fromEntries(Object.entries(v1).map(([path, text]) => [path, `${text} v2`]));
    source.push('s2', Object.keys(v2).map((path): Diff => ({ oldPath: path, newPath: path, renamedFile: false, deletedFile: false })), v2);
    source.calls = [];
    // 1 margin check per call: the 1st call fetches 25 of the 30 changed files and pauses.
    const { statuses, out } = await runCalls(new GitLabAdapter(source), store, checkpoints, 'gitlab', PROJECT, 1);
    expect([statuses[0], statuses.at(-1), out]).toEqual(['more', 'complete', { status: 'complete', partial: false }]);
    expect([...source.reads].sort()).toEqual(Object.keys(v2).sort()); // each changed file once: the walk skipped the saved ones
    expect(source.compares).toEqual(['compare:s1:s2']);
    expect(Object.keys(v2).every((p) => store.text(`gitlab/team/docs/${p}`)!.endsWith('v2\n'))).toBe(true);
  });
});

describe('TestConfluenceCursorContinuation', () => {
  it('a space longer than 1 call resumes at its cursor', async () => {
    const pages = { ENG: Array.from({ length: 7 }, (_, i) => confluencePage(i + 1, { space: 'ENG' })) }; // 4 pages of 2
    const source = new PagedConfluence(pages), store = new Store(), checkpoints = new Checkpoints();
    const { statuses, out } = await runCalls(new ConfluenceAdapter(source), store, checkpoints, 'confluence', 'ENG');
    expect(statuses).toEqual([...Array(3).fill('more'), 'complete']);
    expect(source.cursors).toEqual([null, '2', '4', '6']); // each cursor once
    expect(store.keysEndingWith('.html')).toHaveLength(7);
    expect(out).toEqual({ status: 'complete', partial: false });
  });

  // Added: a long Retry-After while the labels are read keeps the listed pages.
  it('a long retry after while reading the labels keeps the pages read', async () => {
    class LabelWait extends PagedConfluence {
      waits = 1;
      override async deprecatedIds(space: string): Promise<ReadonlySet<string>> {
        if (this.waits-- > 0) throw new WaitRequired(300);
        return super.deprecatedIds(space);
      }
    }
    const source = new LabelWait({ ENG: Array.from({ length: 3 }, (_, i) => confluencePage(i + 1, { space: 'ENG' })) });
    const { statuses } = await runCalls(new ConfluenceAdapter(source), new Store(), new Checkpoints(), 'confluence', 'ENG', 100);
    expect(statuses).toEqual(['retry', 'complete']);
    expect(source.cursors).toEqual([null, '2']); // each cursor once, although the labels waited
  });
});
