// Twin of test_checkpoint_golden.py. Golden sync state: the exact `encodeCheckpoint` text and stored
// objects that a sequence of checkpoints leaves. The expected values live in
// fixtures/checkpoint-golden.json, recorded from this TypeScript code (D2: no byte parity with the
// Python fixture). They change only with a recorded decision. To record them again, delete the file
// and run this test once.
//
// The engine run (`importBatch`) is ticket 04. Until then, `checkpoint` below drives the pure parts the
// same way the run does: fetch, `checkDocument`, `planCheckpoint`, the writes, `finishState`.
//
// Steps: a first sync; an unchanged second run (nothing written, not even the state, I1); a changed and
// a removed document with 2 held-back documents whose older version is stored (withdrawn); an
// unreadable space that keeps its documents, with an unread page that keeps its space's prior cursor;
// a run stopped inside a space (no prior cursor, so none is stored) and its resume; GitLab identifiers.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CONFLUENCE_SOURCE, documentForPage, type ConfluencePage } from '../core/confluence-content.js';
import {
  MAX_DOCUMENT_BYTES, PermanentDocumentError, checkDocument, emptyCheckpoint, encodeCheckpoint, finishState,
  metadataKey, planCheckpoint, storedKeysUnder,
  type Cursor, type Document, type ExcludedDocument, type ImportCheckpoint, type UnreadableProjectOrSpace,
} from '../core/engine-state.js';
import { contentSha } from '../core/formats.js';
import { GITLAB_SOURCE, documentFor, type Identifier } from '../core/gitlab-content.js';
import { markDeprecated } from '../core/metadata.js';
import { confluencePage as page, gitlabDoc } from './support/docs.js';

const TOO_BIG = 'x'.repeat(MAX_DOCUMENT_BYTES + 1); // held back: over 1 MB
const LAST_SYNC = '2026-11-30T03:00:00Z';

/** The corpus bucket and the saved state of 1 sequence. */
class Store {
  readonly objects = new Map<string, string>();
  state: ImportCheckpoint = emptyCheckpoint();
  savedState = '';
  puts: string[] = [];

  put(key: string, text: string): void {
    this.objects.set(key, text);
    this.puts.push(key);
  }

  snapshot(): { state: string; objects: string } {
    const hash = createHash('sha256');
    for (const key of [...this.objects.keys()].sort()) hash.update(`${key}\0${this.objects.get(key)}\0`);
    return { state: this.savedState, objects: hash.digest('hex') };
  }
}

interface Listed {
  /** What the source returns for each listed ref: a document, or null when it cannot be read. */
  readonly fetched: ReadonlyMap<string, Document | null>;
  /** The change token per ref, as the listing reports it. */
  readonly versions: ReadonlyMap<string, string>;
  readonly seenKeys: ReadonlySet<string>;
  readonly cursors: ReadonlyMap<string, Cursor>;
  readonly unreadableProjectsOrSpaces?: ReadonlyMap<string, string>;
  /** Refs listed but not fetched in this checkpoint (the call stopped). */
  readonly pending?: readonly string[];
}

/** 1 checkpoint, as the engine run does it: fetch, hold back, plan, write, save the next state. */
function checkpoint(store: Store, listed: Listed, priorCursors = store.state.cursors, lastSync = ''): void {
  const prior = store.state;
  const excluded = new Map<string, ExcludedDocument>(prior.excluded);
  const superseded: string[] = [];
  const unread: string[] = [];
  const documents: Document[] = [];
  for (const [key, doc] of listed.fetched) {
    const version = listed.versions.get(key) ?? '';
    if (excluded.get(key)?.version === version) continue; // held back at this version: not fetched again
    if (doc === null) {
      unread.push(key);
      continue;
    }
    try {
      checkDocument(doc);
    } catch (e) {
      if (!(e instanceof PermanentDocumentError)) throw e;
      excluded.set(key, { key, version, reason: e.reason, projectOrSpace: e.projectOrSpace, path: e.path });
      superseded.push(key);
      continue;
    }
    documents.push(doc);
    excluded.delete(key);
  }
  const changes = {
    refs: listed.fetched, seenKeys: listed.seenKeys, versions: listed.versions,
    unreadableProjectsOrSpaces: listed.unreadableProjectsOrSpaces, cursors: listed.cursors,
  };
  const plan = planCheckpoint({ prior, documents, changes, unread, pending: listed.pending ?? [], excluded, superseded });
  for (const d of plan.sync.docs) {
    if (d.writeBody) store.put(d.document.key, d.document.body);
    if (d.writeMetadata) store.put(metadataKey(d.document.key), d.document.metadataJson);
  }
  for (const entry of plan.sync.removalMarkers) {
    store.objects.delete(entry.key);
    store.objects.delete(metadataKey(entry.key));
  }
  const withdrawnShas = new Map<string, string | null>();
  for (const key of plan.withdraw) {
    const stored = store.objects.get(metadataKey(key));
    if (stored === undefined) {
      withdrawnShas.set(key, null);
      continue;
    }
    const marked = markDeprecated(stored);
    if (marked !== stored) store.put(metadataKey(key), marked);
    withdrawnShas.set(key, contentSha(marked));
  }
  const unreadable = new Map<string, UnreadableProjectOrSpace>(
    [...(listed.unreadableProjectsOrSpaces ?? new Map<string, string>())].map(([name, reason]) =>
      [name, { projectOrSpace: name, reason, lastGoodSync: prior.unreadable.get(name)?.lastGoodSync ?? lastSync }]),
  );
  store.state = finishState(plan, prior, withdrawnShas, unreadable, listed.cursors, priorCursors);
  const encoded = encodeCheckpoint(store.state);
  if (encoded !== store.savedState) {
    store.savedState = encoded;
    store.puts.push('state');
  }
}

/** A Confluence listing of `spaces`; every listed page is fetched. */
function confluenceListing(spaces: Record<string, readonly ConfluencePage[]>, o: { unreadable?: string[]; unread?: string[] } = {}, store?: Store): Listed {
  const fetched = new Map<string, Document | null>();
  const versions = new Map<string, string>();
  const seen = new Set<string>();
  const cursors = new Map<string, Cursor>();
  for (const [space, pages] of Object.entries(spaces)) {
    const prefix = CONFLUENCE_SOURCE.documentPrefix(space);
    if (o.unreadable?.includes(space)) {
      for (const key of storedKeysUnder(store!.state, [prefix])) seen.add(key);
      const prior = store!.state.cursors.get(prefix);
      if (prior) cursors.set(prefix, prior);
      continue;
    }
    cursors.set(prefix, { spaceId: `id-${space}`, deprecated: String(pages.filter((p) => p.deprecated).length) });
    for (const p of pages) {
      const doc = documentForPage(p);
      fetched.set(doc.key, o.unread?.includes(p.pageId) ? null : doc);
      versions.set(doc.key, String(p.version));
      seen.add(doc.key);
    }
  }
  const unreadable = new Map((o.unreadable ?? []).map((s) => [s, 'HTTP 503']));
  return { fetched, versions, seenKeys: seen, cursors, unreadableProjectsOrSpaces: unreadable };
}

function confluenceSteps(): { steps: Record<string, unknown>; puts: string[][] } {
  const store = new Store();
  const steps: Record<string, unknown> = {};
  const puts: string[][] = [];
  const step = (name: string, listed: Listed, lastSync = ''): void => {
    store.puts = [];
    checkpoint(store, listed, store.state.cursors, lastSync);
    steps[name] = store.snapshot();
    puts.push(store.puts);
  };
  const first = { ENG: [page(1), page(2), page(3)], OPS: [page(10, { space: 'OPS' }), page(11, { space: 'OPS' })] };
  step('confluence-first-sync', confluenceListing(first));
  step('confluence-unchanged', confluenceListing(first));
  const changed = {
    ENG: [page(1, { version: 2 }), page(2, { version: 2, body: TOO_BIG })], // page 3 removed
    OPS: [page(10, { space: 'OPS' }), page(11, { space: 'OPS', version: 2, body: TOO_BIG })],
  };
  step('confluence-changed-removed-withdrawn', confluenceListing(changed));
  const later = { ENG: [page(1, { version: 2, deprecated: true }), page(2, { version: 2, body: TOO_BIG }), page(4)], OPS: changed.OPS };
  step('confluence-unreadable-space-and-unread', confluenceListing(later, { unreadable: ['OPS'], unread: ['4'] }, store), LAST_SYNC);
  return { steps, puts };
}

/** A first import of 1 space stopped after 4 of 7 pages, then resumed. */
function interruptedSteps(): Record<string, unknown> {
  const store = new Store();
  const all = confluenceListing({ BIG: Array.from({ length: 7 }, (_, i) => page(i + 1, { space: 'BIG' })) });
  const keys = [...all.fetched.keys()];
  const part = (from: number, to: number) => new Map([...all.fetched].slice(from, to));
  checkpoint(store, { ...all, fetched: part(0, 4), pending: keys.slice(4) });
  const interrupted = store.snapshot();
  checkpoint(store, { ...all, fetched: part(4, 7) });
  return { 'interrupted-mid-space': interrupted, 'interrupted-resumed': store.snapshot() };
}

/** Identifiers in the metadata file, a removal, and an unread file in another project. */
function gitlabSteps(): Record<string, unknown> {
  const store = new Store();
  const x: Identifier = { kind: 'route', value: '/x' };
  const z: Identifier = { kind: 'jira-key', value: 'Z-1' };
  const listing = (docs: ReturnType<typeof gitlabDoc>[], unread: string[] = []): Listed => {
    const fetched = new Map<string, Document | null>(docs.map((d) => {
      const doc = documentFor({ ...d, blobId: contentSha(d.content) });
      return [doc.key, doc];
    }));
    for (const key of unread) fetched.set(key, null);
    const versions = new Map([...fetched].map(([key, doc]) => [key, doc?.version ?? 'unread']));
    const repos = new Set([...fetched.keys()].map((k) => k.split('/')[1]!));
    const cursors = new Map([...repos].map((r) => [GITLAB_SOURCE.documentPrefix(r), { defaultBranch: 'main', sha: `head-${docs.length}` }]));
    return { fetched, versions, seenKeys: new Set(fetched.keys()), cursors };
  };
  const a = gitlabDoc('a.md', { ids: [z] });
  const b = gitlabDoc('b.md', { ids: [x] });
  const c = gitlabDoc('c.md', { ids: [x] });
  const d = gitlabDoc('d.md', { repo: 's' });
  checkpoint(store, listing([a, b, c, d]));
  const first = store.snapshot();
  checkpoint(store, listing([gitlabDoc('a.md', { body: 'new', ids: [z] }), b, d], ['gitlab/s/e.md']));
  return { 'gitlab-first-sync': first, 'gitlab-changed-removed-and-unread': store.snapshot() };
}

describe('TestGoldenSyncState', () => {
  it('every step gives the recorded bytes', async () => {
    const steps = { ...confluenceSteps().steps, ...interruptedSteps(), ...gitlabSteps() };
    await expect(`${JSON.stringify(steps, null, 2)}\n`).toMatchFileSnapshot('./fixtures/checkpoint-golden.json');
  });

  it('an unchanged run writes nothing not even the state', () => {
    expect(confluenceSteps().puts[1]).toEqual([]);
  });

  it('the steps do what their names say', () => {
    // Guards the fixture: a recorded step that no longer holds back, withdraws or keeps a cursor
    // would still match itself.
    const { steps } = confluenceSteps();
    const state = (name: string) => JSON.parse((steps[name] as { state: string }).state) as {
      entries: Record<string, unknown>; excluded?: Record<string, unknown>; unreadable?: Record<string, unknown>; cursors: Record<string, unknown>;
    };
    const changed = state('confluence-changed-removed-withdrawn');
    expect(Object.keys(changed.entries)).not.toContain('confluence/ENG/3.html');
    expect(Object.keys(changed.excluded ?? {}).sort()).toEqual(['confluence/ENG/2.html', 'confluence/OPS/11.html']);
    const unreadable = state('confluence-unreadable-space-and-unread');
    expect(Object.keys(unreadable.unreadable ?? {})).toEqual(['OPS']);
    expect(unreadable.entries).toHaveProperty(['confluence/OPS/10.html']);
    // Page 4 is unread, so ENG keeps its prior cursor, not the new one with 1 deprecated page.
    expect(unreadable.cursors['confluence/ENG/']).toEqual({ spaceId: 'id-ENG', deprecated: '0' });
    const interrupted = interruptedSteps()['interrupted-mid-space'] as { state: string };
    expect(JSON.parse(interrupted.state).cursors).toEqual({});
  });
});
