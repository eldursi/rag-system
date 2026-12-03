// Twin of test_engine.py: the shared ingestion engine driven through a minimal fake adapter. These tests pin
// the adapter contract: an adapter lists changes since the stored sync state and fetches 1 document; the
// engine owns every write, removal marker, completeness and the state.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../core/config.js';
import { MAX_DOCUMENT_BYTES, PermanentDocumentError, checkDocument, contentTypeFor } from '../core/engine-state.js';
import type { SourceAdapter } from '../core/engine-run.js';
import { runImport } from '../handlers/run-import.js';
import { SourceUnavailable, importAll } from './support/runs.js';
import { FakeAdapter, TwoScopeAdapter } from './support/sources.js';
import { Store, storedState } from './support/stores.js';

const INGESTION = new URL('..', import.meta.url).pathname;

async function run(adapter: SourceAdapter<any>, store = new Store()) {
  return { result: await importAll(adapter, store), store };
}

describe('TestEngine', () => {
  it('writes body metadata file and state', async () => {
    const { result, store } = await run(new FakeAdapter({ 'x/a.md': 'A' }));
    expect(store.text('x/a.md')).toBe('A');
    expect(store.has('x/a.md.metadata.json')).toBe(true);
    expect(store.checkpoints.objects.size).toBe(1);
    expect(result.written).toBe(1);
    expect(result.importComplete).toBe(true);
  });

  it('unchanged bytes are not rewritten and state is handed to the adapter', async () => {
    const { store } = await run(new FakeAdapter({ 'x/a.md': 'A' }));
    store.puts.length = 0;
    const adapter = new FakeAdapter({ 'x/a.md': 'A' });
    const { result } = await run(adapter, store);
    expect(store.puts).toEqual([]);
    expect(result.written).toBe(0);
    expect(adapter.seenState!.entries.has('x/a.md')).toBe(true);
  });

  it('a key missing from seen keys is marked removed', async () => {
    const { store } = await run(new FakeAdapter({ 'x/a.md': 'A', 'x/b.md': 'B' }));
    const { result } = await run(new FakeAdapter({ 'x/a.md': 'A' }), store);
    expect(result.markedRemoved).toBe(1);
    expect(store.has('x/b.md')).toBe(false);
    expect(store.has('x/b.md.metadata.json')).toBe(false);
  });

  it('an unreadable document is kept and the run is incomplete', async () => {
    const { store } = await run(new FakeAdapter({ 'x/a.md': 'A', 'x/b.md': 'B' }));
    const { result } = await run(new FakeAdapter({ 'x/a.md': 'A', 'x/b.md': 'B2' }, { unreadable: ['x/b.md'] }), store);
    expect(result.importComplete).toBe(false);
    expect([result.incomplete, result.markedRemoved]).toEqual([1, 0]);
    expect(store.text('x/b.md')).toBe('B');
  });

  it('listing failure writes and deletes nothing', async () => {
    const { store } = await run(new FakeAdapter({ 'x/a.md': 'A' }));
    store.puts.length = 0;
    await expect(run(new FakeAdapter({}, { failListing: true }), store)).rejects.toThrow('listing failed');
    expect([store.puts, store.deletes]).toEqual([[], []]);
  });
});

describe('TestEngineChecksEveryDocument', () => {
  it('a malformed metadata file is held back and the batch continues', async () => {
    for (const text of ['{"metadataAttributes": ', '{"metadataAttributes": null}', '{"metadataAttributes": [1]}', '[]']) {
      const adapter = new FakeAdapter({ 'x/a.md': 'A', 'x/b.md': 'B' }, { metadata: { 'x/b.md': text } });
      const { result, store } = await run(adapter);
      expect([result.written, result.excluded], text).toEqual([1, 1]);
      expect(store.text('x/a.md')).toBe('A');
      expect(store.has('x/b.md')).toBe(false);
      expect(storedState(store, adapter).excluded.get('x/b.md')!.reason).toBe('metadata-malformed');
    }
  });

  it('a body over 1 MB from any adapter is held back', async () => {
    const big = 'x'.repeat(MAX_DOCUMENT_BYTES + 1);
    const adapter = new FakeAdapter({ 'x/a.md': 'A', 'x/big.md': big });
    const { result, store } = await run(adapter);
    expect([result.written, result.excluded]).toEqual([1, 1]);
    expect(store.has('x/big.md')).toBe(false);
    expect(storedState(store, adapter).excluded.get('x/big.md')!.reason).toBe('over 1 MB');
  });

  it('a body of exactly 1 MB is written', async () => {
    const { result } = await run(new FakeAdapter({ 'x/a.md': 'x'.repeat(MAX_DOCUMENT_BYTES) }));
    expect([result.written, result.excluded]).toEqual([1, 0]);
  });

  // Added: the multi-byte case counts bytes, not characters.
  it('the size check counts bytes of a multi-byte body', () => {
    const body = 'é'.repeat(MAX_DOCUMENT_BYTES / 2 + 1);
    const doc = { key: 'k', body, metadataJson: '{}', version: '', label: '', parent: '', projectOrSpace: 's', path: 'p' };
    expect(() => checkDocument(doc)).toThrow(PermanentDocumentError);
  });
});

describe('TestUnreadableScope', () => {
  async function setUp() {
    const store = new Store();
    await importAll(new TwoScopeAdapter({ 'x/a.md': 'A', 'y/b.md': 'B' }), store);
    return store;
  }

  it('an unreadable scope keeps its keys and cursor and is stale', async () => {
    const store = await setUp();
    const adapter = new TwoScopeAdapter({ 'x/a.md': 'A2' }, '2', ['y']);
    const result = await importAll(adapter, store, { lastSync: '2026-11-30T03:00:00Z' });
    const state = storedState(store, adapter);
    expect(store.text('y/b.md')).toBe('B'); // not marked removed
    expect(result.markedRemoved).toBe(0);
    expect(state.cursors.get('y/')).toEqual({ v: '1' }); // the prior cursor
    expect(state.unreadable.get('y')!.reason).toBe('y answered 503');
    expect(result.unreadable).toBe(1);
    // The other project or space syncs normally.
    expect(store.text('x/a.md')).toBe('A2');
    expect(state.cursors.get('x/')).toEqual({ v: '2' });
    expect(state.unreadable.has('x')).toBe(false);
  });

  it('every scope unreadable is source unavailable and changes nothing', async () => {
    const store = await setUp();
    store.puts.length = 0;
    const adapter = new TwoScopeAdapter({}, '2', ['x', 'y']);
    await expect(importAll(adapter, store)).rejects.toBeInstanceOf(SourceUnavailable);
    expect([store.puts, store.deletes]).toEqual([[], []]);
  });
});

describe('TestSharedHandler', () => {
  // runImport runs 1 project or space call; the region is read once, here.
  async function sessionRegion(env: Record<string, string>): Promise<string> {
    const regions: string[] = [];
    const createClients = (region: string) => {
      regions.push(region);
      throw new Error('stop after the clients');
    };
    const full = { SOURCE_NAME: 'gitlab', S3_BUCKET: 'b', SYSTEM_STATE_TABLE_NAME: 't', REQUESTS_PER_MINUTE: '60', ...env };
    await expect(runImport({}, { awsRequestId: 'x', getRemainingTimeInMillis: () => 0 }, full, async () => {
      throw new Error('not reached');
    }, { createClients })).rejects.toThrow('stop after the clients');
    return regions[0]!;
  }

  it('region defaults to eu-west-1', async () => {
    // Root AGENTS.md rule 1; the shared handler is the one reader of AWS_REGION.
    expect(await sessionRegion({})).toBe('eu-west-1');
  });

  it('region is overridable', async () => {
    expect(await sessionRegion({ AWS_REGION: 'eu-central-1' })).toBe('eu-central-1');
  });

  // Added: a missing SOURCE_NAME fails at cold start with a named error.
  it('a missing required variable fails with ConfigError', async () => {
    const createClients = () => ({ s3: {} as never, dynamo: {} as never, secrets: {} as never });
    await expect(runImport({}, { awsRequestId: 'x', getRemainingTimeInMillis: () => 0 }, {}, async () => {
      throw new Error('not reached');
    }, { createClients })).rejects.toBeInstanceOf(ConfigError);
  });
});

describe('TestContentType', () => {
  it('every written extension has its content type', () => {
    expect(contentTypeFor('gitlab/r/a.md')).toBe('text/markdown; charset=utf-8');
    expect(contentTypeFor('confluence/ENG/1.html')).toBe('text/html; charset=utf-8');
    expect(contentTypeFor('confluence/ENG/1.html.metadata.json')).toBe('application/json');
  });

  it('an unknown extension throws', () => {
    expect(() => contentTypeFor('x/a.png')).toThrow();
  });
});

const importedModules = (dir: string, file: string): string[] =>
  [...readFileSync(join(INGESTION, dir, file), 'utf8').matchAll(/from '(\.[^']+)'/g)].map((m) => m[1]!);

describe('TestSourceIsolation', () => {
  const coreFiles = readdirSync(join(INGESTION, 'core')).filter((f) => f.endsWith('.ts'));
  const sourceOf = (f: string): string | null => (f.startsWith('gitlab-') ? 'gitlab' : f.startsWith('confluence-') ? 'confluence' : null);

  it('no source package imports another source package', () => {
    const offenders = coreFiles.filter((f) => sourceOf(f) !== null).flatMap((f) => importedModules('core', f)
      .filter((m) => ['gitlab', 'confluence'].some((s) => s !== sourceOf(f) && new RegExp(`/${s}-`).test(m)))
      .map((m) => `${f} imports ${m}`));
    expect(offenders).toEqual([]);
  });

  it('the common package names no source', () => {
    const offenders = coreFiles.filter((f) => sourceOf(f) === null).flatMap((f) => importedModules('core', f)
      .filter((m) => /\/(gitlab|confluence)-/.test(m)).map((m) => `${f} imports ${m}`));
    expect(offenders).toEqual([]);
  });
});

describe('TestTestIsolation', () => {
  it('no test module imports another test module', () => {
    const offenders = readdirSync(join(INGESTION, 'tests')).filter((f) => f.endsWith('.test.ts'))
      .flatMap((f) => importedModules('tests', f).filter((m) => m.endsWith('.test.js')).map((m) => `${f} imports ${m}`));
    expect(offenders).toEqual([]);
  });
});
