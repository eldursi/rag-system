// Twin of test_withdrawn_content.py: text withdrawn at the source must not stay citable without a signal.
// 1. A Confluence label-only change (`deprecated` added or removed without an edit) re-fetches the page, so
//    its metadata file carries the new `deprecated` value (the retrieval filter).
// 2. A confirmed deletion at the source is marked removed even when the run is incomplete for that project or space.
// 3. A held-back newer version marks the old stored object `deprecated`.
// 4. A marked removed key is not written again by a later run (a failed ingestion job heals on the next).
import { beforeEach, describe, expect, it } from 'vitest';
import { ConfluenceAdapter } from '../core/confluence-adapter.js';
import { GITLAB_SOURCE, s3KeyFor } from '../core/gitlab-content.js';
import { CONFLUENCE_SOURCE } from '../core/confluence-content.js';
import { METADATA_SUFFIX } from '../core/engine-state.js';
import { GitLabAdapter } from '../core/gitlab-adapter.js';
import type { Diff } from '../core/gitlab-source.js';
import { importAll } from './support/runs.js';
import { FakeConfluence, FakeGitLabProject, PROJECT, confluencePage as page, confluencePageKey as pageKey } from './support/sources.js';
import { Store, storedState } from './support/stores.js';

const key = (path: string): string => s3KeyFor(PROJECT, path);
const changed = (path: string): Diff => ({ oldPath: path, newPath: path, renamedFile: false, deletedFile: false });
const deleted = (path: string): Diff => ({ ...changed(path), deletedFile: true });

function deprecatedFlag(store: Store, objectKey: string): boolean {
  const attrs = JSON.parse(store.text(objectKey + METADATA_SUFFIX)!).metadataAttributes;
  return attrs.deprecated.value.booleanValue;
}

const confluenceSync = (source: FakeConfluence, store: Store) => importAll(new ConfluenceAdapter(source), store);

describe('TestConfluenceLabelOnlyChange', () => {
  let store: Store, source: FakeConfluence;
  beforeEach(async () => {
    store = new Store();
    source = new FakeConfluence({ ENG: [page('1'), page('2')] });
    await confluenceSync(source, store);
    source.reads = [];
  });

  /** Same version, parent and title; only the `deprecated` label changes. */
  const label = (...ids: string[]) => {
    source.pages.ENG = source.pages.ENG!.map((p) => ({ ...p, deprecated: ids.includes(p.pageId) }));
  };

  it('a deprecated label added without an edit refetches the page and flags its metadata file', async () => {
    label('1');
    await confluenceSync(source, store);
    expect(source.reads).toEqual(['1']);
    expect(deprecatedFlag(store, pageKey('ENG', '1'))).toBe(true);
    expect(deprecatedFlag(store, pageKey('ENG', '2'))).toBe(false);
  });

  it('removing the label refetches the page again', async () => {
    label('1');
    await confluenceSync(source, store);
    source.reads = [];
    label();
    await confluenceSync(source, store);
    expect(source.reads).toEqual(['1']);
    expect(deprecatedFlag(store, pageKey('ENG', '1'))).toBe(false);
  });

  it('unchanged labels fetch nothing and rewrite nothing', async () => {
    label('1');
    await confluenceSync(source, store);
    source.reads = [];
    store.puts.length = 0;
    await confluenceSync(source, store);
    expect([source.reads, store.puts]).toEqual([[], []]);
  });

  it('the labelled page ids are kept in the space cursor', async () => {
    label('2', '1');
    await confluenceSync(source, store);
    expect(storedState(store, CONFLUENCE_SOURCE).cursors.get('confluence/ENG/')).toEqual({ spaceId: 'id-ENG', deprecated: '1,2' });
  });
});

describe('TestConfirmedDeletionInAnIncompleteScope', () => {
  it('a gitlab compare deletion is marked removed while another file of the project is unread', async () => {
    const store = new Store(), gitlab = new FakeGitLabProject({ 'a.md': '# a', 'b.md': '# b' });
    await importAll(new GitLabAdapter(gitlab), store);
    gitlab.push('s2', [changed('a.md'), deleted('b.md')], { 'a.md': '# a v2' });
    gitlab.unreadable = new Set(['a.md']);
    const result = await importAll(new GitLabAdapter(gitlab), store);
    expect(result.importComplete).toBe(false);
    expect(result.markedRemoved).toBe(1);
    expect(store.has(key('b.md'))).toBe(false);
    expect(store.text(key('a.md'))).toBe('# a\n'); // unread: kept
  });

  it('a page gone from every space is marked removed while another page of the space is unread', async () => {
    const store = new Store();
    await confluenceSync(new FakeConfluence({ ENG: [page('1'), page('2')] }), store);
    const unread = new FakeConfluence({ ENG: [page('1', { version: 2 })] });
    unread.unread = new Set(['1']);
    const result = await confluenceSync(unread, store);
    expect([result.importComplete, result.markedRemoved]).toEqual([false, 1]);
    expect(store.has(pageKey('ENG', '2'))).toBe(false);
    expect(store.has(pageKey('ENG', '1'))).toBe(true);
  });
});

describe('TestHeldBackNewerVersion', () => {
  let store: Store, gitlab: FakeGitLabProject;
  const run = () => importAll(new GitLabAdapter(gitlab), store);
  const push = (sha: string, bad: string | Uint8Array, compare = true) => {
    gitlab.push(sha, compare ? [changed('bad.md')] : null, { 'a.md': '# a', 'bad.md': bad });
    return run();
  };
  beforeEach(async () => {
    store = new Store();
    gitlab = new FakeGitLabProject({ 'a.md': '# a', 'bad.md': '# old text' });
    await run();
  });

  it('the old object stays but its metadata file says deprecated', async () => {
    expect(deprecatedFlag(store, key('bad.md'))).toBe(false);
    const result = await push('s2', new Uint8Array([0xff, 0x20, 0x6e]));
    expect(result.excluded).toBe(1);
    expect(store.text(key('bad.md'))).toBe('# old text\n'); // the object stays
    expect(deprecatedFlag(store, key('bad.md'))).toBe(true); // but retrieval filters it out
    expect(deprecatedFlag(store, key('a.md'))).toBe(false);
  });

  it('a held back record rewrites nothing', async () => {
    await push('s2', new Uint8Array([0xff]));
    store.puts.length = 0;
    gitlab.push('s3', [changed('a.md')], { 'a.md': '# a v2', 'bad.md': new Uint8Array([0xff]) });
    await run();
    expect(store.puts.filter((p) => p.startsWith(key('bad.md')))).toEqual([]); // I1
  });

  it('a readable fix writes a live metadata file again', async () => {
    await push('s2', new Uint8Array([0xff]));
    await push('s3', '# fixed');
    expect(store.text(key('bad.md'))).toBe('# fixed\n');
    expect(deprecatedFlag(store, key('bad.md'))).toBe(false);
  });

  it('a tree walk refetches a file reverted to its stored blob', async () => {
    // Stored blob B1, B2 excluded, then the file reverts to B1. The tree walk must fetch it again, or its
    // metadata file stays deprecated.
    await push('s2', new Uint8Array([0xff]), false);
    await push('s3', '# old text', false);
    expect(deprecatedFlag(store, key('bad.md'))).toBe(false);
    expect(storedState(store, GITLAB_SOURCE).excluded.has(key('bad.md'))).toBe(false);
  });
});

describe('TestARemovalMarkerStaysDeleted', () => {
  it('a key marked removed is not written again', async () => {
    const store = new Store(), gitlab = new FakeGitLabProject({ 'a.md': '# a', 'b.md': '# b' });
    await importAll(new GitLabAdapter(gitlab), store);
    gitlab.push('s2', [deleted('b.md')], { 'a.md': '# a' });
    await importAll(new GitLabAdapter(gitlab), store); // the ingestion job of this run may end FAILED
    store.puts.length = 0;
    await importAll(new GitLabAdapter(gitlab), store); // the next scheduled sync
    expect(store.has(key('b.md'))).toBe(false);
    expect(store.has(key('b.md') + METADATA_SUFFIX)).toBe(false);
    expect(store.puts).toEqual([]);
    gitlab.push('s3', null, { 'a.md': '# a' }); // even a full tree walk does not bring it back
    await importAll(new GitLabAdapter(gitlab), store);
    expect(store.has(key('b.md'))).toBe(false);
  });
});
