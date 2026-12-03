// Twin of test_import_worker.py: 1 project or space worker checks source ownership before acquiring its
// checkpoint claim.
import { describe, expect, it } from 'vitest';
import { CheckpointOwned, claimCheckpoint } from '../core/checkpoint-claim.js';
import { utcIso } from '../core/formats.js';
import { GitLabAdapter } from '../core/gitlab-adapter.js';
import { importCall, type ImportEvent } from '../core/import-worker.js';
import type { LockItem } from '../core/source-lock-port.js';
import { LockLost } from '../core/source-record.js';
import { Call, HeldLock, fixedContext, lockOf } from './support/calls.js';
import { FakeGitLab, gitlabDoc } from './support/sources.js';
import { SingleCheckpoint, Store, RecordingLogger } from './support/stores.js';

const quiet = () => new RecordingLogger();

describe('ScopeWorkerTest', () => {
  const setUp = () => {
    const checkpoints = new SingleCheckpoint();
    const wiring = { adapter: new GitLabAdapter(new FakeGitLab([gitlabDoc('a.md')])), store: new Store() };
    const event: { -readonly [K in keyof ImportEvent]: unknown } = { source: 'gitlab', projectOrSpace: 'r', owner: 'import#run' };
    const runWorker = (lock: { holder(s: string): Promise<LockItem> }, options = {}) =>
      importCall(event, fixedContext(60_000), 'gitlab', wiring, lock, checkpoints, { log: quiet(), ...options });
    return { checkpoints, wiring, event, runWorker };
  };

  it('worker returns the small completed import contract', async () => {
    const { checkpoints, wiring, runWorker } = setUp();
    expect(await runWorker(new HeldLock('import#run'))).toEqual({ status: 'complete', partial: false });
    expect(wiring.store.has('gitlab/r/a.md')).toBe(true);
    expect(checkpoints.state()).not.toHaveProperty('claim');
  });

  it('lost source lock never creates a claim', async () => {
    const { checkpoints, wiring, runWorker } = setUp();
    await expect(runWorker(new HeldLock('import#other'))).rejects.toBeInstanceOf(LockLost);
    expect(checkpoints.body).toBeNull();
    expect(wiring.store.objects.size).toBe(0);
  });

  it('a draining lock never creates a claim', async () => {
    // Spec 9.2: after a failed Map Run, ImportSource marks the lock draining before its drain and release.
    const { checkpoints, wiring, runWorker } = setUp();
    await expect(runWorker(new HeldLock('import#run', true))).rejects.toBeInstanceOf(LockLost);
    expect(checkpoints.body).toBeNull();
    expect(wiring.store.objects.size).toBe(0);
  });

  it('an expired owner never creates a claim', async () => {
    // Plan section 6: workers check owner, expiry and draining before writes. This import's ownership
    // (start + 12 h 30 min) has ended, so a late call writes nothing, even though nobody took the source yet.
    const { checkpoints, wiring, runWorker } = setUp();
    const start = new Date('2026-12-02T03:00:00Z');
    const lock = lockOf({ lockOwner: 'import#run', lockExpiresAt: utcIso(new Date(start.getTime() + 45_000_000)) });
    await expect(runWorker(lock, { now: new Date(start.getTime() + 45_000_000) })).rejects.toBeInstanceOf(LockLost);
    expect(checkpoints.body).toBeNull();
    expect(wiring.store.objects.size).toBe(0);
    const out = await runWorker(lock, { now: new Date(start.getTime() + 45_000_000 - 60_000) });
    expect(out.status).toBe('complete');
  });

  it('unconfigured scope never creates a claim', async () => {
    const { checkpoints, event, runWorker } = setUp();
    event.projectOrSpace = 'other';
    await expect(runWorker(new HeldLock('import#run'))).rejects.toMatchObject({ name: 'ImportRequestInvalid' });
    expect(checkpoints.body).toBeNull();
  });

  it('wrong source never creates a claim', async () => {
    const { checkpoints, event, runWorker } = setUp();
    event.source = 'confluence';
    await expect(runWorker(new HeldLock('import#run'))).rejects.toMatchObject({ name: 'ImportRequestInvalid' });
    expect(checkpoints.body).toBeNull();
  });

  // Added: an owner without the `import#` prefix (for example an index owner) is refused too.
  it('an owner that is not an import owner never creates a claim', async () => {
    const { checkpoints, event, runWorker } = setUp();
    event.owner = 'index#run';
    await expect(runWorker(new HeldLock('index#run'))).rejects.toMatchObject({ name: 'ImportRequestInvalid' });
    expect(checkpoints.body).toBeNull();
  });

  it('existing claim fails without changing it', async () => {
    const { checkpoints, wiring, runWorker } = setUp();
    await claimCheckpoint(checkpoints, 'r', 'another-invocation', 'old');
    const saved = checkpoints.body;
    await expect(runWorker(new HeldLock('import#run'))).rejects.toBeInstanceOf(CheckpointOwned);
    expect(checkpoints.body).toBe(saved);
    expect(wiring.store.objects.size).toBe(0);
  });

  // Added: the worker result for each engine outcome and its log line (R10).
  it('the log line keeps the literal event term and the request counters', async () => {
    const { runWorker } = setUp();
    const log = new RecordingLogger();
    await runWorker(new HeldLock('import#run'), { log, retry: { calls: 7, http429: 2, rateRemaining: '9' } });
    expect(log.payload('RAG_INGEST_SCOPE_DONE')).toMatchObject({
      source: 'gitlab', projectOrSpace: 'r', status: 'complete', partial: false, written: 1, marked_removed: 0, unread: 0,
      excludedDocuments: 0, unreadableProjectsOrSpaces: 0, calls: 7, http429: 2, rateRemaining: '9',
    });
  });

  it('an unread document ends the call failed with DocumentReadFailed', async () => {
    const checkpoints = new SingleCheckpoint();
    const wiring = { adapter: new GitLabAdapter(new FakeGitLab([gitlabDoc('a.md')], ['gitlab/r/b.md'])), store: new Store() };
    const out = await importCall({ source: 'gitlab', projectOrSpace: 'r', owner: 'import#run' }, fixedContext(60_000), 'gitlab', wiring,
      new HeldLock('import#run'), checkpoints, { log: quiet() });
    expect(out).toEqual({ status: 'failed', error: 'DocumentReadFailed' });
  });

  it('an unreadable project ends the call failed with ListingUnavailable', async () => {
    const { ListingUnavailable } = await import('../core/engine-state.js');
    class Unreadable extends GitLabAdapter {
      override async listDocuments(): Promise<never> {
        throw new ListingUnavailable('503');
      }
    }
    const wiring = { adapter: new Unreadable(new FakeGitLab([gitlabDoc('a.md')])), store: new Store() };
    const out = await importCall({ source: 'gitlab', projectOrSpace: 'r', owner: 'import#run' }, fixedContext(60_000), 'gitlab', wiring,
      new HeldLock('import#run'), new SingleCheckpoint(), { log: quiet() });
    expect(out).toEqual({ status: 'failed', error: 'ListingUnavailable' });
  });

  it('a held-back document ends the call complete and partial', async () => {
    const checkpoints = new SingleCheckpoint();
    const big = gitlabDoc('big.md', { body: 'x'.repeat(1024 * 1024 + 1) });
    const wiring = { adapter: new GitLabAdapter(new FakeGitLab([big])), store: new Store() };
    const out = await importCall({ source: 'gitlab', projectOrSpace: 'r', owner: 'import#run' }, fixedContext(60_000), 'gitlab', wiring,
      new HeldLock('import#run'), checkpoints, { log: quiet() });
    expect(out).toEqual({ status: 'complete', partial: true });
  });
});

/** A store that dies after the first metadata file write. */
class CrashAfterMetadata extends Store {
  crash = true;
  override async put(key: string, body: Uint8Array): Promise<void> {
    await super.put(key, body);
    if (this.crash && key.endsWith('.metadata.json')) {
      this.crash = false;
      throw new Error('killed after metadata write');
    }
  }
}

describe('ScopeRepairTest', () => {
  it('repair deletes inflight s3 objects of a document the source then deleted', async () => {
    const now = new Date('2026-12-02T00:00:00Z');
    const checkpoints = new SingleCheckpoint(), store = new CrashAfterMetadata();
    const event = { source: 'gitlab', projectOrSpace: 'r', owner: 'import#run' };
    const docs = [gitlabDoc('a.md', { ids: [{ kind: 'route', value: '/x' }] }), gitlabDoc('b.md')];
    await expect(importCall(event, fixedContext(60_000), 'gitlab', { adapter: new GitLabAdapter(new FakeGitLab(docs)), store },
      new HeldLock('import#run'), checkpoints, { now, log: quiet() })).rejects.toThrow('killed after metadata write');

    const later = { adapter: new GitLabAdapter(new FakeGitLab([gitlabDoc('b.md')])), store };
    const out = await importCall(event, fixedContext(60_000), 'gitlab', later, new HeldLock('import#run'), checkpoints,
      { now: new Date(now.getTime() + 3_600_000), log: quiet() });
    expect(out).toEqual({ status: 'complete', partial: false });
    expect(store.has('gitlab/r/a.md')).toBe(false);
    expect(store.has('gitlab/r/a.md.metadata.json')).toBe(false); // Added: the whole pair goes, not only the body
    expect(store.has('gitlab/r/b.md')).toBe(true);
    expect(Object.keys(checkpoints.state().entries).sort()).toEqual(['gitlab/r/b.md']);
  });
});

/** A lock that ImportSource marks draining after `checks` owner checks (its Map Run failed meanwhile). */
class DrainsAfter {
  putsAtDrain: number | null = null;
  constructor(private left: number, private readonly store: Store) {}

  async holder(): Promise<LockItem> {
    this.left -= 1;
    if (this.left < 0 && this.putsAtDrain === null) this.putsAtDrain = this.store.puts.length;
    return { lockExpiresAt: '2999-01-01T00:00:00Z', lockOwner: 'import#run', ...(this.left < 0 ? { draining: true } : {}) };
  }
}

describe('DrainingTest', () => {
  // Spec 9.2: a worker call already running when the lock turns draining stops at its next owner check.
  const event = { source: 'gitlab', projectOrSpace: 'r', owner: 'import#run' };

  it('a running call writes nothing after the lock turns draining', async () => {
    const docs = Array.from({ length: 60 }, (_, i) => gitlabDoc(`d${i}.md`)); // 3 steps of 25
    const store = new Store(), checkpoints = new SingleCheckpoint();
    const wiring = { adapter: new GitLabAdapter(new FakeGitLab(docs)), store };
    const lock = new DrainsAfter(40, store); // the lock turns draining during the first step
    await expect(importCall(event, fixedContext(10_000_000), 'gitlab', wiring, lock, checkpoints, { log: quiet() })).rejects.toBeInstanceOf(LockLost);
    expect(store.puts.length).toBe(lock.putsAtDrain); // not 1 write after the first draining check
    const written = new Set(store.keysEndingWith('.md'));
    const checkpoint = checkpoints.state();
    expect(written.size).toBeLessThan(60);
    // Every written but unsaved body is in flight under the claim, so the next claimant repairs it (9.1.3).
    const unsaved = [...written].filter((k) => !(k in checkpoint.entries));
    expect(unsaved.every((k) => checkpoint.claim.inFlight.includes(k))).toBe(true);
  });

  it('a late call after the release or a takeover writes nothing', async () => {
    for (const holder of [{}, { lockOwner: 'import#newer' }]) {
      const store = new Store(), checkpoints = new SingleCheckpoint();
      const wiring = { adapter: new GitLabAdapter(new FakeGitLab([gitlabDoc('a.md')])), store };
      await expect(importCall(event, new Call('c'), 'gitlab', wiring, lockOf(holder), checkpoints, { log: quiet() })).rejects.toBeInstanceOf(LockLost);
      expect([store.objects.size, checkpoints.body]).toEqual([0, null]);
    }
  });
});
