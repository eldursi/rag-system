// Twin of test_checkpoint_claim.py: a project or space claim precedes every write and keeps interrupted work.
import { describe, expect, it } from 'vitest';
import {
  CheckpointConflict, CheckpointOwned, claimCheckpoint, expiredClaim, type CleanupCheckpointStore, type CheckpointStorePort,
  type StoredCheckpoint,
} from '../core/checkpoint-claim.js';
import { decodeCheckpoint, emptyCheckpoint } from '../core/engine-state.js';
import { GITLAB_SOURCE } from '../core/gitlab-content.js';
import { stableJson } from '../core/formats.js';

/** 1 conditional checkpoint object; the ETag is the write count. */
class MemoryStore implements CheckpointStorePort {
  value: string | null = null;
  etag: string | null = null;
  revision = 0;

  async read(): Promise<StoredCheckpoint> {
    return { body: this.value, etag: this.etag };
  }

  async write(projectOrSpace: string, body: string, etag: string | null): Promise<string> {
    if (etag !== this.etag) throw new CheckpointConflict(projectOrSpace);
    this.revision += 1;
    this.etag = String(this.revision);
    this.value = body;
    return this.etag;
  }
}

const parsed = (store: MemoryStore): Record<string, any> => JSON.parse(store.value!);

describe('ScopeClaimTest', () => {
  it('new claim starts from a valid empty checkpoint', async () => {
    const claim = await claimCheckpoint(new MemoryStore(), 'p', 'first', 'later');
    expect(decodeCheckpoint(GITLAB_SOURCE, stableJson(claim.state))).toEqual(emptyCheckpoint());
  });

  it('live claim blocks other writer and preserves checkpoint', async () => {
    const store = new MemoryStore();
    await store.write('p', '{"entries":{"a":1}}', null);
    const first = await claimCheckpoint(store, 'p', 'first', '2026-12-03T00:00:00Z');
    await first.beforeWrite(['a']);
    const saved = store.value;
    await expect(claimCheckpoint(store, 'p', 'second', '2026-12-03T01:00:00Z')).rejects.toBeInstanceOf(CheckpointOwned);
    expect(store.value).toBe(saved);
    expect(JSON.parse(saved!).entries).toEqual({ a: 1 });
  });

  it('expiry alone does not allow recovery', async () => {
    const store = new MemoryStore();
    await (await claimCheckpoint(store, 'p', 'first', '2000-01-01T00:00:00Z')).beforeWrite(['a']);
    await expect(claimCheckpoint(store, 'p', 'second', '2026-12-03T00:00:00Z')).rejects.toBeInstanceOf(CheckpointOwned);
  });

  it('proven stopped writer is repaired before new work', async () => {
    const store = new MemoryStore();
    await (await claimCheckpoint(store, 'p', 'first', '2000-01-01T00:00:00Z')).beforeWrite(['a']);
    const second = await claimCheckpoint(store, 'p', 'second', '2026-12-03T00:00:00Z', {
      stopped: async (invocation) => invocation === 'first',
    });
    await expect(second.beforeWrite(['b'])).rejects.toBeInstanceOf(CheckpointOwned);
    const repaired: string[] = [];
    await second.repair(async (key) => {
      repaired.push(key);
    });
    expect(repaired).toEqual(['a']);
    await second.beforeWrite(['b']);
    await second.checkpoint({ entries: { b: 2 } });
    await second.finish({ entries: { b: 2 } });
    expect(parsed(store)).toEqual({ entries: { b: 2 } });
  });

  it('conflict stops a writer from advancing', async () => {
    const store = new MemoryStore();
    const first = await claimCheckpoint(store, 'p', 'first', '2026-12-03T00:00:00Z');
    await store.write('p', '{"entries": {}}', store.etag);
    await expect(first.beforeWrite(['a'])).rejects.toBeInstanceOf(CheckpointConflict);
    await expect(first.finish({ entries: { a: 1 } })).rejects.toBeInstanceOf(CheckpointConflict);
  });

  it('interleaved claims have only one winner', async () => {
    class RacingStore extends MemoryStore {
      override async read(): Promise<StoredCheckpoint> {
        const seen = await super.read();
        if (seen.etag === null) await this.write('p', '{"claim":{"invocation":"winner","expiresAt":"later","inFlight":[]}}', null);
        return seen;
      }
    }
    const store = new RacingStore();
    await expect(claimCheckpoint(store, 'p', 'loser', 'later')).rejects.toBeInstanceOf(CheckpointConflict);
    expect(parsed(store).claim.invocation).toBe('winner');
  });

  it('failed repair keeps claim and inflight keys', async () => {
    const store = new MemoryStore();
    await (await claimCheckpoint(store, 'p', 'first', 'old')).beforeWrite(['a', 'b']);
    const second = await claimCheckpoint(store, 'p', 'second', 'later', { stopped: async () => true });
    await expect(second.repair(async (key) => {
      throw new Error(key);
    })).rejects.toThrow('a');
    await expect(second.finish({ entries: {} })).rejects.toBeInstanceOf(CheckpointOwned);
    expect(parsed(store).claim.inFlight).toEqual(['a', 'b']);
  });

  it('finish cannot clear uncheckpointed inflight work', async () => {
    const store = new MemoryStore();
    const claim = await claimCheckpoint(store, 'p', 'first', 'later');
    await claim.beforeWrite(['a']);
    await expect(claim.finish({ entries: { a: 1 } })).rejects.toBeInstanceOf(CheckpointOwned);
    expect(parsed(store).claim.inFlight).toEqual(['a']);
  });

  it('repair cannot clear current invocations inflight work', async () => {
    const store = new MemoryStore();
    const claim = await claimCheckpoint(store, 'p', 'first', 'later');
    await claim.beforeWrite(['a']);
    await expect(claim.repair(async () => undefined)).rejects.toBeInstanceOf(CheckpointOwned);
    expect(parsed(store).claim.inFlight).toEqual(['a']);
  });

  it('proven recovery repairs a torn body and metadata pair', async () => {
    const store = new MemoryStore();
    await store.write('p', JSON.stringify({ entries: { a: { body: 'old', metadata: 'old' } } }), null);
    const first = await claimCheckpoint(store, 'p', 'first', 'old');
    await first.beforeWrite(['a']);
    const objects: Record<string, string> = { body: 'new', metadata: 'old' };
    const second = await claimCheckpoint(store, 'p', 'second', 'later', { stopped: async () => true });
    await second.repair(async (key) => {
      Object.assign(objects, (second.state.entries as Record<string, object>)[key]);
    });
    expect(objects).toEqual((second.state.entries as Record<string, object>).a);
    await second.finish(second.state);
  });

  // Added: the claim's first write is conditional on "no object yet" (R4), so 2 first writers cannot both win.
  it('the first claim of a new scope writes with no etag', async () => {
    const writes: (string | null)[] = [];
    class Recording extends MemoryStore {
      override async write(p: string, body: string, etag: string | null): Promise<string> {
        writes.push(etag);
        return super.write(p, body, etag);
      }
    }
    const store = new Recording();
    const claim = await claimCheckpoint(store, 'p', 'first', 'later');
    await claim.finish({ entries: {} });
    expect(writes).toEqual([null, '1']);
  });

  // Added: a malformed claim or a corrupt checkpoint refuses the call before any write.
  it('a corrupt checkpoint or malformed claim is refused', async () => {
    const store = new MemoryStore();
    await store.write('p', '{not json', null);
    await expect(claimCheckpoint(store, 'p', 'x', 'later')).rejects.toMatchObject({ name: 'StateCorruptError' });
    const bad = new MemoryStore();
    await bad.write('p', '{"claim":{"invocation":"old","expiresAt":"2000-01-01T00:00:00Z"}}', null);
    await expect(claimCheckpoint(bad, 'p', 'x', 'later', { stopped: async () => true }))
      .rejects.toMatchObject({ name: 'CheckpointInvalid' });
    await expect(claimCheckpoint(new MemoryStore(), 'p', '', 'later')).rejects.toMatchObject({ name: 'CheckpointInvalid' });
  });

  // Added: a checkpoint saved as `"claim": null` has no claim (a claim that was cleared).
  it('a null claim is no claim', async () => {
    const store = new MemoryStore();
    await store.write('p', '{"claim":null,"entries":{}}', null);
    const claim = await claimCheckpoint(store, 'p', 'second', 'later');
    expect(claim.needsRepair).toBe(false);
    expect(parsed(store).claim.invocation).toBe('second');
  });
});

// Added: after a lost write the claim is closed, and every later write throws (R4: a stale writer stops).
describe('ClosedClaimTest', () => {
  async function lost(): Promise<{ store: MemoryStore; claim: Awaited<ReturnType<typeof claimCheckpoint>> }> {
    const store = new MemoryStore();
    const claim = await claimCheckpoint(store, 'p', 'first', 'later');
    store.etag = 'taken-by-another'; // another writer changed the object
    await expect(claim.beforeWrite(['a'])).rejects.toBeInstanceOf(CheckpointConflict);
    return { store, claim };
  }

  it('a lost write closes the claim for checkpoint, before write, repair and finish', async () => {
    const { claim } = await lost();
    await expect(claim.checkpoint({ entries: {} })).rejects.toBeInstanceOf(CheckpointConflict);
    await expect(claim.beforeWrite(['b'])).rejects.toBeInstanceOf(CheckpointConflict);
    await expect(claim.repair(async () => undefined)).rejects.toBeInstanceOf(CheckpointConflict);
    await expect(claim.finish({ entries: {} })).rejects.toBeInstanceOf(CheckpointConflict);
  });

  it('a lost final write closes the claim and keeps the other writers object', async () => {
    const store = new MemoryStore();
    const claim = await claimCheckpoint(store, 'p', 'first', 'later');
    store.etag = 'taken-by-another';
    const before = store.value;
    await expect(claim.finish({ entries: { a: 1 } })).rejects.toBeInstanceOf(CheckpointConflict);
    expect(store.value).toBe(before);
    await expect(claim.finish({ entries: {} })).rejects.toBeInstanceOf(CheckpointConflict);
  });

  it('a state that holds a claim, or empty in flight keys, are refused before any write', async () => {
    const store = new MemoryStore();
    const claim = await claimCheckpoint(store, 'p', 'first', 'later');
    const written = store.revision;
    await expect(claim.checkpoint({ claim: {} })).rejects.toMatchObject({ name: 'CheckpointInvalid' });
    await expect(claim.finish({ claim: {} })).rejects.toMatchObject({ name: 'CheckpointInvalid' });
    await expect(claim.beforeWrite([])).rejects.toMatchObject({ name: 'CheckpointInvalid' });
    await expect(claim.beforeWrite([''])).rejects.toMatchObject({ name: 'CheckpointInvalid' });
    expect(store.revision).toBe(written);
  });
});

describe('ExpiredClaimTest', () => {
  const NOW = new Date('2026-12-03T12:00:00Z');
  const stoppedFor = async (body: string | null, invocation = 'old') => {
    const store = new MemoryStore();
    if (body !== null) await store.write('p', body, null);
    return expiredClaim(store, 'p', NOW)(invocation);
  };

  it('only the invocation that holds a claim past its expiry is proven stopped', async () => {
    expect(await stoppedFor('{"claim":{"invocation":"old","expiresAt":"2026-12-03T11:59:59Z"}}')).toBe(true);
    expect(await stoppedFor('{"claim":{"invocation":"old","expiresAt":"2026-12-03T12:00:00Z"}}')).toBe(false); // not past
    expect(await stoppedFor('{"claim":{"invocation":"old","expiresAt":"2026-12-03T11:59:59Z"}}', 'other')).toBe(false);
  });

  it('no object, no claim or a malformed expiry is not proof', async () => {
    expect(await stoppedFor(null)).toBe(false);
    expect(await stoppedFor('{"claim":null}')).toBe(false);
    expect(await stoppedFor('{"claim":{"invocation":"old","expiresAt":"2000-01-01"}}')).toBe(false);
    expect(await stoppedFor('{"claim":{"invocation":"old","expiresAt":"2026-13-45T99:99:99Z"}}')).toBe(false);
  });
});

describe('ClaimDeleteTest', () => {
  class DeletableStore extends MemoryStore implements CleanupCheckpointStore {
    deleted: string[] = [];
    async *listProjectsOrSpaces(): AsyncIterable<string> {}
    async delete(projectOrSpace: string, etag: string): Promise<void> {
      if (etag !== this.etag) throw new CheckpointConflict(projectOrSpace);
      this.deleted.push(projectOrSpace);
      this.value = null;
    }
  }

  it('a removed scope with no entries is deleted with its etag', async () => {
    const store = new DeletableStore();
    const claim = await claimCheckpoint(store, 'p', 'first', 'later');
    await claim.delete();
    expect(store.deleted).toEqual(['p']);
    await expect(claim.delete()).rejects.toBeInstanceOf(CheckpointConflict); // the claim is closed
  });

  it('a scope that still has entries or in flight work is not deleted', async () => {
    const withEntries = new DeletableStore();
    await withEntries.write('p', '{"entries":{"a":1}}', null);
    await expect((await claimCheckpoint(withEntries, 'p', 'first', 'later')).delete()).rejects.toBeInstanceOf(CheckpointOwned);
    const inFlight = new DeletableStore();
    const claim = await claimCheckpoint(inFlight, 'p', 'first', 'later');
    await claim.beforeWrite(['a']);
    await expect(claim.delete()).rejects.toBeInstanceOf(CheckpointOwned);
    expect(withEntries.deleted.concat(inFlight.deleted)).toEqual([]);
  });

  it('a delete that loses the etag closes the claim', async () => {
    const store = new DeletableStore();
    const claim = await claimCheckpoint(store, 'p', 'first', 'later');
    store.etag = 'taken-by-another';
    await expect(claim.delete()).rejects.toBeInstanceOf(CheckpointConflict);
    await expect(claim.delete()).rejects.toBeInstanceOf(CheckpointConflict);
  });
});
