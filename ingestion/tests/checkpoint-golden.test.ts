// Twin of test_checkpoint_golden.py. Golden sync state: the exact `encodeCheckpoint` text and stored
// objects that a sequence of checkpoints leaves. The expected values live in
// fixtures/checkpoint-golden.json, recorded from this TypeScript code (D2: no byte parity with the
// Python fixture). They change only with a recorded decision. To record them again, delete the file
// and run this test once.
//
// Ticket 04: every step runs the real `importBatch` (claim, repair, run) over an adapter that serves the
// listing, with the engine's own stores. The recorded bytes did not change when the real run replaced the
// hand-driven pure parts, which is the check that the run keeps the decisions.
//
// Steps: a first sync; an unchanged second run (nothing written, not even the state, I1); a changed and
// a removed document with 2 held-back documents whose older version is stored (withdrawn); an
// unreadable space that keeps its documents, with an unread page that keeps its space's prior cursor;
// a run stopped inside a space (no prior cursor, so none is stored) and its resume; GitLab identifiers.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { claimCheckpoint } from '../core/checkpoint-claim.js';
import { CONFLUENCE_SOURCE, documentForPage, type ConfluencePage } from '../core/confluence-content.js';
import { importBatch, type SourceAdapter } from '../core/engine-run.js';
import {
  ListingUnavailable, MAX_DOCUMENT_BYTES, encodeCheckpoint,
  type Cursor, type Document, type ImportCheckpoint, type SourceShape,
} from '../core/engine-state.js';
import { contentSha } from '../core/formats.js';
import { GITLAB_SOURCE, documentFor, type Identifier } from '../core/gitlab-content.js';
import { repairer } from '../core/import-worker.js';
import { confluencePage as page, gitlabDoc } from './support/docs.js';
import { RecordingLogger, Store, storedState } from './support/stores.js';

const TOO_BIG = 'x'.repeat(MAX_DOCUMENT_BYTES + 1); // held back: over 1 MB
const LAST_SYNC = '2026-11-30T03:00:00Z';

/** The corpus bucket and the saved checkpoints of 1 sequence: the engine's own stores, joined for assertions. */
class RunStore extends Store {
  savedState = '';
  /** The keys the last step wrote, with `state` once when the saved checkpoints changed. */
  stepPuts: string[] = [];

  constructor(readonly shape: SourceShape) {
    super();
  }

  get state(): ImportCheckpoint {
    return storedState(this, this.shape);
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
}

/** The listing as a source adapter: each project or space lists its refs, or is unreadable. */
class ListedAdapter implements SourceAdapter<string> {
  readonly name: string;
  readonly checkpointPrefix: string;
  readonly keyPrefix: string;
  readonly cursorFields: readonly string[];
  readonly optionalCursorFields: readonly string[];
  fetchedCount = 0;

  constructor(private readonly shape: SourceShape, readonly projectsOrSpaces: readonly string[], private readonly listed: Listed) {
    ({ name: this.name, checkpointPrefix: this.checkpointPrefix, keyPrefix: this.keyPrefix, cursorFields: this.cursorFields, optionalCursorFields: this.optionalCursorFields } = shape);
  }

  documentPrefix(projectOrSpace: string): string {
    return this.shape.documentPrefix(projectOrSpace);
  }

  async listDocuments(_state: ImportCheckpoint, scope: string) {
    const prefix = this.documentPrefix(scope);
    const reason = this.listed.unreadableProjectsOrSpaces?.get(scope);
    if (reason !== undefined) throw new ListingUnavailable(reason);
    const under = (keys: Iterable<string>) => [...keys].filter((k) => k.startsWith(prefix));
    const cursor = this.listed.cursors.get(prefix);
    return {
      changes: {
        refs: new Map(under(this.listed.fetched.keys()).map((k) => [k, k])),
        seenKeys: new Set(under(this.listed.seenKeys)),
        versions: new Map(under(this.listed.versions.keys()).map((k) => [k, this.listed.versions.get(k)!])),
        cursors: cursor ? new Map([[prefix, cursor]]) : new Map<string, Cursor>(),
      },
      listing: null,
      waitSeconds: 0,
    };
  }

  async fetch(ref: string): Promise<Document | null> {
    this.fetchedCount += 1;
    return this.listed.fetched.get(ref) ?? null;
  }
}

/**
 * 1 call of the real `importBatch` per project or space of the listing (claim, repair, run), as the sync
 * machine does. `stopAfter` is the size of a checkpoint step and ends the call at the time margin after the first step.
 */
async function checkpoint(store: RunStore, scopes: readonly string[], listed: Listed, lastSync = '', stopAfter?: number): Promise<void> {
  const adapter = new ListedAdapter(store.shape, scopes, listed);
  const putsBefore = store.puts.length;
  for (const scope of scopes) {
    const claim = await claimCheckpoint(store.checkpoints, scope, 'golden', '2999-01-01T00:00:00Z', { stopped: async () => true });
    if (claim.needsRepair) await claim.repair(repairer(adapter, store, claim, async () => {}));
    for (;;) {
      const out = await importBatch(adapter, store, scope, claim, async () => {}, {
        lastSync, log: new RecordingLogger(), checkpointEvery: stopAfter ?? undefined, shouldStop: () => stopAfter !== undefined && adapter.fetchedCount >= stopAfter,
      });
      if (out.status !== 'more' || stopAfter !== undefined) break;
    }
  }
  const encoded = encodeCheckpoint(store.state);
  store.stepPuts = store.puts.slice(putsBefore);
  if (encoded !== store.savedState) {
    store.savedState = encoded;
    store.stepPuts.push('state');
  }
}

/** A Confluence listing of `spaces`; every listed page is fetched. An unreadable space is not listed. */
function confluenceListing(spaces: Record<string, readonly ConfluencePage[]>, o: { unreadable?: string[]; unread?: string[] } = {}): Listed {
  const fetched = new Map<string, Document | null>();
  const versions = new Map<string, string>();
  const seen = new Set<string>();
  const cursors = new Map<string, Cursor>();
  for (const [space, pages] of Object.entries(spaces)) {
    if (o.unreadable?.includes(space)) continue;
    cursors.set(CONFLUENCE_SOURCE.documentPrefix(space), { spaceId: `id-${space}`, deprecated: String(pages.filter((p) => p.deprecated).length) });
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

async function confluenceSteps(): Promise<{ steps: Record<string, unknown>; puts: string[][] }> {
  const store = new RunStore(CONFLUENCE_SOURCE);
  const steps: Record<string, unknown> = {};
  const puts: string[][] = [];
  const step = async (name: string, spaces: readonly string[], listed: Listed, lastSync = ''): Promise<void> => {
    await checkpoint(store, spaces, listed, lastSync);
    steps[name] = store.snapshot();
    puts.push(store.stepPuts);
  };
  const first = { ENG: [page(1), page(2), page(3)], OPS: [page(10, { space: 'OPS' }), page(11, { space: 'OPS' })] };
  await step('confluence-first-sync', ['ENG', 'OPS'], confluenceListing(first));
  await step('confluence-unchanged', ['ENG', 'OPS'], confluenceListing(first));
  const changed = {
    ENG: [page(1, { version: 2 }), page(2, { version: 2, body: TOO_BIG })], // page 3 removed
    OPS: [page(10, { space: 'OPS' }), page(11, { space: 'OPS', version: 2, body: TOO_BIG })],
  };
  await step('confluence-changed-removed-withdrawn', ['ENG', 'OPS'], confluenceListing(changed));
  const later = { ENG: [page(1, { version: 2, deprecated: true }), page(2, { version: 2, body: TOO_BIG }), page(4)], OPS: changed.OPS };
  await step('confluence-unreadable-space-and-unread', ['ENG', 'OPS'], confluenceListing(later, { unreadable: ['OPS'], unread: ['4'] }), LAST_SYNC);
  return { steps, puts };
}

/** A first import of 1 space stopped after 4 of 7 pages, then resumed. */
async function interruptedSteps(): Promise<Record<string, unknown>> {
  const store = new RunStore(CONFLUENCE_SOURCE);
  const all = confluenceListing({ BIG: Array.from({ length: 7 }, (_, i) => page(i + 1, { space: 'BIG' })) });
  await checkpoint(store, ['BIG'], all, '', 4);
  const interrupted = store.snapshot();
  await checkpoint(store, ['BIG'], all);
  return { 'interrupted-mid-space': interrupted, 'interrupted-resumed': store.snapshot() };
}

/** Identifiers in the metadata file, a removal, and an unread file in another project. */
async function gitlabSteps(): Promise<Record<string, unknown>> {
  const store = new RunStore(GITLAB_SOURCE);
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
  await checkpoint(store, ['r', 's'], listing([a, b, c, d]));
  const first = store.snapshot();
  await checkpoint(store, ['r', 's'], listing([gitlabDoc('a.md', { body: 'new', ids: [z] }), b, d], ['gitlab/s/e.md']));
  return { 'gitlab-first-sync': first, 'gitlab-changed-removed-and-unread': store.snapshot() };
}

describe('TestGoldenSyncState', () => {
  it('every step gives the recorded bytes', async () => {
    const steps = { ...(await confluenceSteps()).steps, ...(await interruptedSteps()), ...(await gitlabSteps()) };
    await expect(`${JSON.stringify(steps, null, 2)}\n`).toMatchFileSnapshot('./fixtures/checkpoint-golden.json');
  });

  it('an unchanged run writes nothing not even the state', async () => {
    expect((await confluenceSteps()).puts[1]).toEqual([]);
  });

  it('the steps do what their names say', async () => {
    // Guards the fixture: a recorded step that no longer holds back, withdraws or keeps a cursor
    // would still match itself.
    const { steps } = await confluenceSteps();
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
    const interrupted = (await interruptedSteps())['interrupted-mid-space'] as { state: string };
    expect(JSON.parse(interrupted.state).cursors).toEqual({});
  });
});
