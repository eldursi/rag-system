// Twin of test_sync.py: GitLab end to end through `importBatch` (every project or space, `support/runs.ts`
// `importAll`) against in-memory fakes (zero AWS, ADR-0013): the objects and removal markers a run writes, as
// observable writes rather than a plan.
import { describe, expect, it } from 'vitest';
import { metadataKey } from '../core/engine-state.js';
import { GitLabAdapter } from '../core/gitlab-adapter.js';
import { s3KeyFor } from '../core/gitlab-content.js';
import type { SourceDoc } from '../core/gitlab-content.js';
import { importAll } from './support/runs.js';
import { FakeGitLab, gitlabDoc as doc } from './support/sources.js';
import { Store } from './support/stores.js';

function attributeOf(store: Store, path: string, name: string): unknown {
  const metadata = JSON.parse(store.text(metadataKey(s3KeyFor('r', path)))!);
  const value = metadata.metadataAttributes[name]?.value ?? {};
  return Object.values(value)[0] ?? null;
}

const identifiersOf = (store: Store, path: string) => attributeOf(store, path, 'identifiers');

async function sync(docs: SourceDoc[], store = new Store()) {
  const result = await importAll(new GitLabAdapter(new FakeGitLab(docs)), store);
  return { result, store };
}

describe('TestExportBatch', () => {
  it('markdown extensions keep distinct case sensitive keys and remove independently', async () => {
    const store = new Store();
    await sync([doc('guide.md'), doc('guide.MD'), doc('mixed.Md')], store);
    for (const path of ['guide.md', 'guide.MD', 'mixed.Md']) {
      const key = s3KeyFor('r', path);
      expect(store.has(key)).toBe(true);
      expect(store.has(metadataKey(key))).toBe(true);
      const metadata = JSON.parse(store.text(metadataKey(key))!);
      expect(metadata.metadataAttributes.url.value.stringValue).toBe(`http://u/${path}`);
    }
    await sync([doc('guide.md'), doc('mixed.Md')], store);
    expect(store.has(s3KeyFor('r', 'guide.MD'))).toBe(false);
    expect(store.has(s3KeyFor('r', 'guide.md'))).toBe(true);
  });

  it('first run writes body metadata file and state', async () => {
    const { result, store } = await sync([doc('a.md')]);
    const key = s3KeyFor('r', 'a.md');
    expect(store.has(key)).toBe(true);
    expect(store.has(metadataKey(key))).toBe(true);
    expect(store.checkpoints.objects.has('r')).toBe(true);
    expect(result.written).toBe(1);
  });

  it('renamed doc writes new evidence and marks old evidence removed', async () => {
    // A rename is a new key plus a deletion. The old document must not linger.
    const store = new Store();
    const ident = { kind: 'route', value: '/checkout' };
    await sync([doc('old-name.md', { ids: [ident] })], store);
    const oldKey = s3KeyFor('r', 'old-name.md'), newKey = s3KeyFor('r', 'new-name.md');
    const { result } = await sync([doc('new-name.md', { ids: [ident] })], store);
    expect(result.markedRemoved).toBe(1);
    expect(store.has(oldKey)).toBe(false);
    expect(store.has(metadataKey(oldKey))).toBe(false);
    expect(store.has(newKey)).toBe(true);
  });

  it('identifiers reach the metadata file as kind hash value', async () => {
    // Evaluation drafting reads identifiers from the metadata file; the exact index is retired (D-268).
    const { store } = await sync([doc('a.md', { ids: [{ kind: 'service-repo', value: 'payments' }] })]);
    expect(identifiersOf(store, 'a.md')).toEqual(['service-repo#payments']);
  });

  it('a deleted document loses its body and metadata file', async () => {
    const store = new Store();
    await sync([doc('a.md', { ids: [{ kind: 'route', value: '/checkout' }] }), doc('b.md')], store);
    const { result } = await sync([doc('b.md')], store); // a.md deleted
    const key = s3KeyFor('r', 'a.md');
    expect(result.markedRemoved).toBe(1);
    expect(store.has(key)).toBe(false);
    expect(store.has(metadataKey(key))).toBe(false);
  });

  it('a deprecated document is flagged in its metadata file', async () => {
    // A deprecation closes the document for retrieval through the `deprecated` filter key.
    const store = new Store();
    const ids = [{ kind: 'route', value: '/checkout' }];
    await sync([doc('a.md', { body: 'current runbook', ids })], store);
    expect(attributeOf(store, 'a.md', 'deprecated')).toBe(false);
    await sync([doc('a.md', { body: '---\nstatus: deprecated\n---\ncurrent runbook', ids })], store);
    expect(attributeOf(store, 'a.md', 'deprecated')).toBe(true);
  });

  it('corrupt state aborts before deleting prior evidence', async () => {
    // A source listing that no longer contains the document must not remove its S3 object until an owner
    // restores or deletes the state.
    const store = new Store();
    await sync([doc('gone.md', { ids: [{ kind: 'route', value: '/checkout' }] })], store);
    const goneKey = s3KeyFor('r', 'gone.md');
    store.checkpoints.objects.set('r', { body: '{not json', etag: 'corrupt' });
    store.puts.length = 0;
    store.deletes.length = 0;
    await expect(sync([], store)).rejects.toThrow(/checkpoint is corrupt/);
    await expect(sync([], store)).rejects.toMatchObject({ name: 'StateCorruptError' });
    expect(store.has(goneKey)).toBe(true);
  });

  it('identifier change rewrites the metadata file', async () => {
    const store = new Store();
    await sync([doc('a.md', { ids: [{ kind: 'route', value: '/old' }] })], store);
    await sync([doc('a.md', { ids: [{ kind: 'route', value: '/new' }] })], store);
    expect(identifiersOf(store, 'a.md')).toEqual(['route#/new']);
  });

  it('a shared identifier stays on both documents', async () => {
    const { store } = await sync([doc('a.md', { ids: [{ kind: 'route', value: '/x' }] }), doc('b.md', { ids: [{ kind: 'route', value: '/x' }] })]);
    expect(identifiersOf(store, 'a.md')).toEqual(['route#/x']);
    expect(identifiersOf(store, 'b.md')).toEqual(['route#/x']);
  });
});

describe('TestCheckpointFromThePreviousRelease', () => {
  // D-268 keeps every checkpoint: an entry the previous release wrote still carries `identifiers` (its
  // exact-index rows). The importer ignores that field, rewrites nothing and drops it on its next save.
  it('an entry with retired identifiers loads and causes no rewrite', async () => {
    const docs = [doc('a.md', { ids: [{ kind: 'route', value: '/x' }] }), doc('b.md')];
    const store = new Store();
    await sync(docs, store);
    for (const [name, { body, etag }] of [...store.checkpoints.objects]) {
      const state = JSON.parse(body);
      for (const [key, entry] of Object.entries<Record<string, unknown>>(state.entries)) {
        entry.identifiers = key.endsWith('a.md') ? [{ kind: 'route', value: '/x' }] : [];
      }
      store.checkpoints.objects.set(name, { body: JSON.stringify(state), etag });
    }
    store.puts.length = 0;
    store.deletes.length = 0;

    const { result } = await sync(docs, store);

    expect([result.written, store.puts, store.deletes]).toEqual([0, [], []]);
    for (const { body } of store.checkpoints.objects.values()) {
      expect(Object.values<object>(JSON.parse(body).entries).every((e) => !('identifiers' in e))).toBe(true);
    }
  });
});
