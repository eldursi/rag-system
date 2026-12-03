// Twin of test_error_policy.py: the ingestion error policy, driven through `importBatch` (`support/runs.ts`
// `importAll`) on the shared engine. A permanent error (not UTF-8, over 1 MB, a metadata file over the KB cap)
// holds the document back: the sync state records its path, GitLab blob id or Confluence page version, and
// reason, and it is fetched again only when that version changes. Nothing is ever marked removed because it
// could not be read. TestTransientRetries (429, 5xx, broken responses and the run budget) runs the engine over
// the real HTTP client and the fake `fetch`.
import { describe, expect, it } from 'vitest';
import { ConfluenceAdapter } from '../core/confluence-adapter.js';
import {
  ListingUnavailable, MAX_DOCUMENT_BYTES, PermanentDocumentError, checkDocument, metadataKey, type Document,
} from '../core/engine-state.js';
import { GitLabAdapter } from '../core/gitlab-adapter.js';
import { GITLAB_SOURCE, s3KeyFor } from '../core/gitlab-content.js';
import { METADATA_MAX_KEYS } from '../core/metadata.js';
import type { ConfluencePage } from '../core/confluence-content.js';
import { GitLabHttpSource } from '../sources/gitlab-client.js';
import { SleepRecorder, noWaitRetry, terminated } from './support/fake-http.js';
import { GitLabApi } from './support/gitlab-api.js';
import { importAll } from './support/runs.js';
import { FakeConfluence, FakeGitLabProject, PROJECT, confluencePage } from './support/sources.js';
import { RecordingLogger, Store, checkpointText, storedState } from './support/stores.js';

const GOOD = 'good.md', BAD = 'bad.md';
const GOOD_KEY = s3KeyFor(PROJECT, GOOD), BAD_KEY = s3KeyFor(PROJECT, BAD);
const bytes = (...values: number[]) => new Uint8Array(values);
const NOT_UTF8 = bytes(0xff, 0xfe, 0x20, 0x6e, 0x6f, 0x74);

/** A project at commit `sha`; the compare answers null, so a moved HEAD walks the tree. */
function project(files: Record<string, string | Uint8Array>, sha = 's1'): FakeGitLabProject {
  const fake = new FakeGitLabProject(files);
  fake.sha = sha;
  return fake;
}

const run = (fake: FakeGitLabProject, store: Store, log = new RecordingLogger()) => importAll(new GitLabAdapter(fake), store, { log });
const state = (store: Store) => storedState(store, GITLAB_SOURCE);

function heldBackLine(log: RecordingLogger): Record<string, unknown> {
  expect(log.errors().filter((l) => l.startsWith('RAG_INGEST_HELD_BACK '))).toHaveLength(1);
  return log.payload('RAG_INGEST_HELD_BACK');
}

describe('TestHeldBack', () => {
  it('a non utf8 file is held back and nothing else is affected', async () => {
    const store = new Store();
    await run(project({ [GOOD]: '# good', [BAD]: '# bad v1' }), store);
    const log = new RecordingLogger();
    const result = await run(project({ [GOOD]: '# good v2', [BAD]: NOT_UTF8 }, 's2'), store, log);
    expect(store.text(GOOD_KEY)).toBe('# good v2\n'); // other documents sync
    expect(store.text(BAD_KEY)).toBe('# bad v1\n'); // its existing object stays
    expect([result.markedRemoved, result.excluded]).toEqual([0, 1]);
    expect(result.importComplete).toBe(true); // held-back is handled, not unread
    const record = state(store).excluded.get(BAD_KEY)!;
    expect([record.path, record.reason]).toEqual([BAD, 'not UTF-8']);
    expect(record.version).not.toBe('');
    expect(heldBackLine(log)).toEqual({ source: 'gitlab', projectOrSpace: PROJECT, path: BAD, reason: 'not UTF-8' });
  });

  it('a file over 1 mb is held back', async () => {
    const store = new Store();
    const result = await run(project({ [BAD]: 'x'.repeat(MAX_DOCUMENT_BYTES + 1) }), store);
    expect(result.excluded).toBe(1);
    expect(store.has(BAD_KEY)).toBe(false);
    expect(state(store).excluded.get(BAD_KEY)!.reason).toBe('over 1 MB');
  });

  it('an unchanged blob is not fetched again even after a force push', async () => {
    const store = new Store();
    await run(project({ [GOOD]: '# good', [BAD]: bytes(0xff) }), store);
    // Force-push: a new commit, the full tree walked again, every blob unchanged.
    const fake = project({ [GOOD]: '# good', [BAD]: bytes(0xff) }, 's9');
    const result = await run(fake, store);
    expect(fake.reads).toEqual([]);
    expect(result.excluded).toBe(1);
    expect(state(store).excluded.has(BAD_KEY)).toBe(true);
  });

  it('a changed blob is fetched and leaves held back once readable', async () => {
    const store = new Store();
    await run(project({ [BAD]: bytes(0xff) }), store);
    const fake = project({ [BAD]: '# fixed' }, 's2');
    const result = await run(fake, store);
    expect(fake.reads).toEqual([BAD]);
    expect(store.text(BAD_KEY)).toBe('# fixed\n');
    expect(result.excluded).toBe(0);
    expect(state(store).excluded.size).toBe(0);
  });

  it('a held back file deleted at the source leaves the state', async () => {
    const store = new Store();
    await run(project({ [GOOD]: '# good', [BAD]: bytes(0xff) }), store);
    await run(project({ [GOOD]: '# good' }, 's2'), store); // the deleting commit
    expect(state(store).excluded.size).toBe(0);
  });

  it('a state without held back has no held back record', async () => {
    const store = new Store();
    await run(project({ [GOOD]: '# good' }), store);
    expect(checkpointText(store)).not.toContain('heldBack');
    expect(checkpointText(store)).not.toContain('"excluded"');
  });
});

describe('TestMetadataOverCap', () => {
  // A metadata file over the KB metadata cap would fail the whole ingestion job, so the engine holds back
  // the document instead of writing it.
  const longTitle = (body: string) => `---\ntitle: ${'t'.repeat(1100)}\n---\n${body}`;

  it('a long front matter title is held back not written', async () => {
    const store = new Store();
    await run(project({ [GOOD]: '# good', [BAD]: '# bad v1' }), store);
    const oldMetadata = store.text(metadataKey(BAD_KEY))!;
    const log = new RecordingLogger();
    const result = await run(project({ [GOOD]: '# good v2', [BAD]: longTitle('# Long title\n') }, 's2'), store, log);
    expect(store.text(GOOD_KEY)).toBe('# good v2\n'); // other documents sync
    expect(store.text(BAD_KEY)).toBe('# bad v1\n'); // its stored body stays
    // The over-cap metadata file is never written; the old one only turns deprecated.
    expect(oldMetadata).toContain('"booleanValue":false');
    expect(store.text(metadataKey(BAD_KEY))).toBe(oldMetadata.replace('"booleanValue":false', '"booleanValue":true'));
    expect([result.excluded, result.markedRemoved]).toEqual([1, 0]);
    expect(result.importComplete).toBe(true);
    const record = state(store).excluded.get(BAD_KEY)!;
    expect([record.path, record.reason]).toEqual([BAD, 'metadata-over-cap']);
    expect(heldBackLine(log)).toEqual({ source: 'gitlab', projectOrSpace: PROJECT, path: BAD, reason: 'metadata-over-cap' });
  });

  it('a new document over the cap writes nothing', async () => {
    const store = new Store();
    const result = await run(project({ [BAD]: longTitle('body\n') }), store);
    expect([result.excluded, result.written]).toEqual([1, 0]);
    expect(store.has(BAD_KEY)).toBe(false);
    expect(store.has(metadataKey(BAD_KEY))).toBe(false);
  });

  it('too many keys is over the cap', () => {
    const attrs = Object.fromEntries(Array.from({ length: METADATA_MAX_KEYS + 1 }, (_, i) => [`k${i}`, { value: { type: 'BOOLEAN', booleanValue: true } }]));
    const doc: Document = {
      key: 'k.md', body: 'b', metadataJson: JSON.stringify({ metadataAttributes: attrs }), version: '', label: '', parent: '',
      projectOrSpace: 's', path: 'p',
    };
    let caught: unknown;
    try {
      checkDocument(doc);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(PermanentDocumentError);
    expect((caught as PermanentDocumentError).reason).toBe('metadata-over-cap');
  });
});

/** Counts the fetches of a Confluence adapter. */
class FetchCounter extends ConfluenceAdapter {
  fetched = 0;
  override async fetch(ref: Parameters<ConfluenceAdapter['fetch']>[0]) {
    this.fetched += 1;
    return super.fetch(ref);
  }
}

describe('TestConfluenceHeldBack', () => {
  // The same engine policy, keyed on the page version.
  it('a page over 1 mb is held back until its version changes', async () => {
    const store = new Store();
    const big = `<p>${'x'.repeat(MAX_DOCUMENT_BYTES)}</p>`;
    const page = (version: number, body: string): ConfluencePage & { deprecated?: boolean } => confluencePage('42', { version, body }) as never;
    const first = await importAll(new FetchCounter(new FakeConfluence({ ENG: [page(3, big)] })), store);
    expect([first.excluded, first.written]).toEqual([1, 0]);

    const same = new FetchCounter(new FakeConfluence({ ENG: [page(3, big)] }));
    await importAll(same, store);
    expect(same.fetched).toBe(0); // unchanged version: not fetched again

    const fixed = new FetchCounter(new FakeConfluence({ ENG: [page(4, '<p>small</p>')] }));
    const result = await importAll(fixed, store);
    expect([fixed.fetched, result.written, result.excluded]).toEqual([1, 1, 0]);
  });
});

// --- Transient errors through the real HTTP client ---------------------------------------------------
/** `files` maps path -> [blob id, text]; the compare answers 404, so a moved HEAD walks the tree. */
function api(files: Record<string, [string, string]>, sha = 'c1'): GitLabApi {
  return new GitLabApi({ [PROJECT]: Object.fromEntries(Object.entries(files).map(([p, [blobId, raw]]) => [p, { blobId, raw }])) }, { sha });
}

function httpRun(fake: GitLabApi, store: Store, sleep?: SleepRecorder, fetchFn: typeof fetch = fake.fetch) {
  const source = new GitLabHttpSource({
    baseUrl: 'https://gitlab.example.com', token: 'tok', allowedProjects: [PROJECT], retry: noWaitRetry(sleep, 1), fetch: fetchFn,
  });
  return importAll(new GitLabAdapter(source), store);
}

describe('TestTransientRetries', () => {
  it('429 then 200 succeeds after honouring retry after', async () => {
    const fake = api({ [GOOD]: ['g1', '# good'] });
    fake.failures.set(GOOD, [[429, 7]]);
    const sleep = new SleepRecorder();
    const store = new Store();
    const result = await httpRun(fake, store, sleep);
    expect(store.text(GOOD_KEY)).toBe('# good\n');
    expect(result.importComplete).toBe(true);
    expect(sleep.waits).toEqual([7]);
  });

  it('a file that exhausts its retries keeps its object and does not advance', async () => {
    const store = new Store();
    await httpRun(api({ [GOOD]: ['g1', '# good'], [BAD]: ['b1', '# bad v1'] }), store);
    const fake = api({ [GOOD]: ['g1', '# good'], [BAD]: ['b2', '# bad v2'] }, 'c2');
    fake.failures.set(BAD, null); // 503 on every attempt
    const result = await httpRun(fake, store);
    expect(fake.fileReads.filter((p) => p === BAD)).toHaveLength(4); // 4 attempts
    expect(store.text(BAD_KEY)).toBe('# bad v1\n'); // old object stays
    expect(result.importComplete).toBe(false); // last complete sync withheld: the next run retries
    expect([result.incomplete, result.markedRemoved, result.excluded]).toEqual([1, 0, 0]);
    expect(state(store).entries.get(BAD_KEY)!.version).toBe('b1'); // not advanced
    expect(state(store).cursors.get(s3KeyFor(PROJECT, ''))).toMatchObject({ sha: 'c1' }); // nor is the project SHA
  });

  it('a broken response is retried then left unread', async () => {
    // undici raises `TypeError: terminated` when the body is cut while it is read.
    const store = new Store();
    await httpRun(api({ [GOOD]: ['g1', '# good'], [BAD]: ['b1', '# bad v1'] }), store);
    const fake = api({ [GOOD]: ['g1', '# good'], [BAD]: ['b2', '# bad v2'] }, 'c2');
    const brokenFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes(`/repository/files/${BAD}`)) {
        fake.fileReads.push(BAD);
        throw terminated();
      }
      return fake.fetch(input, init);
    }) as typeof fetch;
    const result = await httpRun(fake, store, undefined, brokenFetch);
    expect(fake.fileReads.filter((p) => p === BAD)).toHaveLength(4); // 4 attempts
    expect(store.text(BAD_KEY)).toBe('# bad v1\n'); // old object stays
    expect([result.importComplete, result.incomplete]).toEqual([false, 1]);
  });

  it('a broken tree listing makes the project unreadable', async () => {
    const fake = new GitLabApi({ [PROJECT]: {} }, { failing: { [PROJECT]: terminated() } });
    const source = new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com', token: 't', allowedProjects: [PROJECT], retry: noWaitRetry(), fetch: fake.fetch });
    await expect(source.listTree(PROJECT, { branch: 'main', sha: 'c1', webUrl: '' })).rejects.toBeInstanceOf(ListingUnavailable);
  });

  it('the run budget stops retrying further documents', async () => {
    const fake = api({ 'a.md': ['a', '# a'], 'b.md': ['b', '# b'], 'c.md': ['c', '# c'] });
    fake.failures.set('a.md', [[429, 60], [429, 60], [429, 60]]); // 180 s: the whole run budget
    fake.failures.set('b.md', [[503, undefined]]);
    const sleep = new SleepRecorder();
    const result = await httpRun(fake, new Store(), sleep);
    expect(sleep.waits.reduce((a, b) => a + b, 0)).toBe(180);
    expect(fake.fileReads.filter((p) => p === 'b.md')).toHaveLength(1); // budget spent: not retried
    expect([result.written, result.incomplete]).toEqual([2, 1]);
  });
});
