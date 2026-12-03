// Twin of test_import_completeness.py (F3): an unread file keeps its object and withholds the last complete
// sync. A listed file whose content fetch fails is PRESERVED (its key stays in `seenKeys`, so it is never
// marked removed). The run must also say it is incomplete: otherwise Bedrock indexes the retained old object
// with zero document failures and the workflow advances the Last complete sync. Incompleteness travels from the
// source client (an unread file) through `importBatch` (`ImportResult.importComplete`) into the worker result,
// which the state machine gates the last complete sync write on.
import { beforeEach, describe, expect, it } from 'vitest';
import { GitLabAdapter } from '../core/gitlab-adapter.js';
import { s3KeyFor } from '../core/gitlab-content.js';
import { importAll } from './support/runs.js';
import { FakeGitLab, FakeGitLabProject, gitlabDoc as doc, readListing } from './support/sources.js';
import { Store } from './support/stores.js';

const A_KEY = s3KeyFor('r', 'a.md'), B_KEY = s3KeyFor('r', 'b.md');

describe('TestSourceReportsIncompleteness', () => {
  // The adapter already preserves the file; it must also SAY the import was incomplete.
  const listing = (files: Record<string, string>, unreadable: string[] = []) => {
    const project = new FakeGitLabProject(files);
    project.unreadable = new Set(unreadable);
    return readListing(project);
  };

  it('unreadable file is reported incomplete and still preserved', async () => {
    const got = await listing({ 'good.md': '# ok', 'bad.md': '# x' }, ['bad.md']); // the fetch of bad.md fails
    const badKey = s3KeyFor('team/docs', 'bad.md');
    expect(got.seenKeys.has(badKey)).toBe(true); // preserved: never marked removed
    expect([...got.incompleteKeys]).toEqual([badKey]);
  });

  it('a fully readable export is complete', async () => {
    expect((await listing({ 'good.md': '# ok' })).incompleteKeys.size).toBe(0);
  });
});

describe('TestSyncPropagatesIncompleteness', () => {
  let store: Store;
  beforeEach(async () => {
    // First run: both docs readable, both indexed.
    store = new Store();
    await importAll(new GitLabAdapter(new FakeGitLab([doc('a.md'), doc('b.md')])), store);
    store.deletes.length = 0;
  });

  const runWithBUnread = () => importAll(new GitLabAdapter(new FakeGitLab([doc('a.md')], [B_KEY])), store);

  it('incomplete listing marks the result incomplete without marking anything removed', async () => {
    const result = await runWithBUnread();
    expect(result.importComplete).toBe(false);
    expect([result.incomplete, result.markedRemoved]).toEqual([1, 0]);
    expect(store.has(B_KEY)).toBe(true); // preserved
    expect(store.deletes).toEqual([]); // not marked removed
    expect(store.has(A_KEY)).toBe(true); // the readable doc is unaffected
  });

  it('repeated failure never advances beyond incomplete', async () => {
    // The same file failing night after night must keep reporting incomplete, so the last complete sync gate
    // never lets the retained old body look freshly verified.
    for (let i = 0; i < 3; i++) {
      const result = await runWithBUnread();
      expect(result.importComplete).toBe(false);
      expect(store.has(B_KEY)).toBe(true);
    }
  });
});
