// Twin of test_import_export.py: scope imports claim each write before changing the corpus.
import { describe, expect, it } from 'vitest';
import { CheckpointConflict, claimCheckpoint } from '../core/checkpoint-claim.js';
import { ListingUnavailable } from '../core/engine-state.js';
import { importBatch, type Listed, type Listing } from '../core/engine-run.js';
import { GitLabAdapter } from '../core/gitlab-adapter.js';
import { FakeGitLab, gitlabDoc } from './support/sources.js';
import { SingleCheckpoint, Store } from './support/stores.js';

/** Every write and delete must name a document that is in flight under the claim in the checkpoint. */
class GuardedStore extends Store {
  constructor(private readonly checkpointStore: SingleCheckpoint, private readonly failMetadata = false) {
    super();
  }

  private assertClaimed(key: string, what: string): void {
    const claim = this.checkpointStore.state().claim;
    if (!claim.inFlight.includes(key.replace(/\.metadata\.json$/, ''))) throw new Error(`${what} without claim: ${key}`);
  }

  override async put(key: string, body: Uint8Array): Promise<void> {
    this.assertClaimed(key, 'write');
    if (this.failMetadata && key.endsWith('.metadata.json')) throw new Error('interrupted after body');
    await super.put(key, body);
  }

  override async delete(key: string): Promise<void> {
    this.assertClaimed(key, 'delete');
    await super.delete(key);
  }
}

const noOwnerCheck = async (): Promise<void> => {};
const adapterOf = (...docs: ReturnType<typeof gitlabDoc>[]) => new GitLabAdapter(new FakeGitLab(docs));

describe('ScopeExportTest', () => {
  it('unreadable scope is stale and keeps its checkpoint', async () => {
    class Unreadable extends GitLabAdapter {
      override async listDocuments(): Promise<Listed<never>> {
        throw new ListingUnavailable('source unavailable');
      }
    }
    const checkpoints = new SingleCheckpoint();
    const claim = await claimCheckpoint(checkpoints, 'r', 'run', 'later');
    const store = new GuardedStore(checkpoints);
    const { result } = await importBatch(new Unreadable(new FakeGitLab([gitlabDoc('a.md')])), store, 'r', claim, noOwnerCheck, { log: { info() {}, error() {} } });
    expect(result.importComplete).toBe(true); // D-74: unreadable keeps everything; ImportSource fails an all-unreadable source
    expect(result.unreadable).toBe(1);
    expect(store.objects.size).toBe(0);
  });

  it('claim precedes body and metadata and checkpoint releases it', async () => {
    const checkpoints = new SingleCheckpoint();
    const claim = await claimCheckpoint(checkpoints, 'r', 'run', 'later');
    const store = new GuardedStore(checkpoints);
    const adapter = adapterOf(gitlabDoc('a.md', { ids: [{ kind: 'route', value: '/x' }] }));
    let checks = 0;
    const { result } = await importBatch(adapter, store, 'r', claim, async () => { checks += 1; });
    expect(result.written).toBe(1);
    expect(store.has('gitlab/r/a.md')).toBe(true);
    expect(checkpoints.state()).not.toHaveProperty('claim');
    expect(checkpoints.state().entries).toHaveProperty(['gitlab/r/a.md']);
    expect(checks).toBeGreaterThanOrEqual(2);
  });

  it('failed metadata write keeps inflight for repair', async () => {
    const checkpoints = new SingleCheckpoint();
    const claim = await claimCheckpoint(checkpoints, 'r', 'run', 'later');
    const store = new GuardedStore(checkpoints, true);
    await expect(importBatch(adapterOf(gitlabDoc('a.md')), store, 'r', claim, noOwnerCheck)).rejects.toThrow('interrupted');
    expect(checkpoints.state().claim.inFlight).toEqual(['gitlab/r/a.md']);
    expect(store.has('gitlab/r/a.md')).toBe(true);
  });

  it('stale claim cannot write any object', async () => {
    const checkpoints = new SingleCheckpoint();
    const claim = await claimCheckpoint(checkpoints, 'r', 'run', 'later');
    await checkpoints.write('r', checkpoints.body!, checkpoints.etag);
    const store = new GuardedStore(checkpoints);
    await expect(importBatch(adapterOf(gitlabDoc('a.md')), store, 'r', claim, noOwnerCheck)).rejects.toBeInstanceOf(CheckpointConflict);
    expect(store.objects.size).toBe(0);
  });

  it("another scope's claim cannot authorize this export", async () => {
    const checkpoints = new SingleCheckpoint();
    const claim = await claimCheckpoint(checkpoints, 'other', 'run', 'later');
    const store = new GuardedStore(checkpoints);
    await expect(importBatch(adapterOf(gitlabDoc('a.md')), store, 'r', claim, noOwnerCheck))
      .rejects.toMatchObject({ name: 'ImportRequestInvalid' });
    expect(store.objects.size).toBe(0);
  });

  it('loss of source ownership stops later writes and keeps inflight', async () => {
    const checkpoints = new SingleCheckpoint();
    const claim = await claimCheckpoint(checkpoints, 'r', 'run', 'later');
    const store = new GuardedStore(checkpoints);
    let checks = 0;
    const assertOwner = async (): Promise<void> => {
      checks += 1;
      if (checks === 4) throw new Error('lock lost');
    };
    await expect(importBatch(adapterOf(gitlabDoc('a.md')), store, 'r', claim, assertOwner)).rejects.toThrow('lock lost');
    expect(store.has('gitlab/r/a.md')).toBe(true);
    expect(store.has('gitlab/r/a.md.metadata.json')).toBe(false);
    expect(checkpoints.state().claim.inFlight).toEqual(['gitlab/r/a.md']);
  });

  it('removed document deletes only its claimed objects and exact row', async () => {
    const checkpoints = new SingleCheckpoint();
    const store = new GuardedStore(checkpoints);
    const ident = { kind: 'route', value: '/shared' };
    const documents = [gitlabDoc('a.md', { ids: [ident] }), gitlabDoc('b.md', { ids: [ident] })];
    const first = await claimCheckpoint(checkpoints, 'r', 'first', 'later');
    await importBatch(adapterOf(...documents), store, 'r', first, noOwnerCheck);
    const second = await claimCheckpoint(checkpoints, 'r', 'second', 'later');
    await importBatch(adapterOf(...documents.slice(1)), store, 'r', second, noOwnerCheck);
    expect(store.has('gitlab/r/a.md')).toBe(false);
    expect(store.has('gitlab/r/b.md')).toBe(true);
  });

  // Added: the saved listing guard (a call that pauses writes its listing only under the owner check).
  it('a listing saved by a paused call is written only after an owner check', async () => {
    class Pausing extends GitLabAdapter {
      override async listDocuments(): Promise<Listed<never>> {
        return { changes: null, listing: { version: 1, x: 1 } as Listing, waitSeconds: 0 };
      }
    }
    const checkpoints = new SingleCheckpoint();
    const claim = await claimCheckpoint(checkpoints, 'r', 'run', 'later');
    const store = new Store();
    const events: string[] = [];
    const put = store.put.bind(store);
    store.put = async (k, b) => { events.push(`put ${k}`); await put(k, b); };
    const out = await importBatch(new Pausing(new FakeGitLab([gitlabDoc('a.md')])), store, 'r', claim, async () => { events.push('owner'); });
    expect(out.status).toBe('more');
    expect(events).toEqual(['owner', 'owner', 'put ingestion-state/gitlab/listings/r.json']);
  });

  // Added: every write and every delete of the corpus is directly preceded by an owner check.
  it('every write and delete is directly preceded by an owner check', async () => {
    const events: string[] = [];
    const store = new Store();
    const [put, remove] = [store.put.bind(store), store.delete.bind(store)];
    store.put = async (k, b) => { events.push(`put ${k}`); await put(k, b); };
    store.delete = async (k) => { events.push(`delete ${k}`); await remove(k); };
    const assertOwner = async (): Promise<void> => { events.push('owner'); };
    const checkpoints = new SingleCheckpoint();
    const first = await claimCheckpoint(checkpoints, 'r', 'first', 'later');
    await importBatch(adapterOf(gitlabDoc('a.md'), gitlabDoc('b.md')), store, 'r', first, assertOwner);
    const second = await claimCheckpoint(checkpoints, 'r', 'second', 'later');
    await importBatch(adapterOf(gitlabDoc('b.md', { body: 'changed' })), store, 'r', second, assertOwner); // a.md removed, b.md rewritten
    const writes = events.map((e, i) => [e, i] as const).filter(([e]) => e !== 'owner');
    expect(writes.filter(([e]) => e.startsWith('delete ')).length).toBe(2); // a.md and its metadata file
    expect(writes.filter(([e]) => e.startsWith('put ')).length).toBeGreaterThanOrEqual(5);
    for (const [event, index] of writes) expect(events[index - 1], `${event} at ${index}`).toBe('owner');
  });
});
