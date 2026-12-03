// Twin of test_checkpoint.py: 1 project or space over several worker calls (spec F2, F4, F5, F9). The worker
// checkpoints every CHECKPOINT_EVERY documents and stops at the time margin with `more`. A call that dies
// keeps every saved document and leaves its claim; once that claim has expired, the next call repairs the
// torn pairs and fetches only what was not saved. The cursor moves only at the end.
import { describe, expect, it } from 'vitest';
import { CheckpointOwned } from '../core/checkpoint-claim.js';
import { ConfluenceAdapter } from '../core/confluence-adapter.js';
import type { PageSummary } from '../core/confluence-source.js';
import { contentSha } from '../core/formats.js';
import { WaitRequired } from '../core/retry.js';
import { CHECKPOINT_EVERY, importCall, type LambdaCall } from '../core/import-worker.js';
import { Call, HeldLock } from './support/calls.js';
import { FakeConfluence, confluencePage } from './support/sources.js';
import { RecordingLogger, SingleCheckpoint, Store } from './support/stores.js';

const SPACE = 'BIG';
const PAGES = 3 * CHECKPOINT_EVERY + 5;
const NOW = new Date('2026-12-02T00:00:00Z');
const EVENT = { source: 'confluence', projectOrSpace: SPACE, owner: 'import#run-1' };

class WaitOnce extends FakeConfluence {
  private waitAt: string | null;
  constructor(pages: ConstructorParameters<typeof FakeConfluence>[0], waitAt: number) {
    super(pages);
    this.waitAt = String(waitAt);
  }

  override async readPage(summary: PageSummary) {
    if (summary.pageId === this.waitAt) {
      this.waitAt = null;
      throw new WaitRequired(900);
    }
    return super.readPage(summary);
  }
}

const run = (source: FakeConfluence, store: Store, checkpoints: SingleCheckpoint, ctx: LambdaCall, now = NOW) =>
  importCall(EVENT, ctx, 'confluence', { adapter: new ConfluenceAdapter(source), store }, new HeldLock('import#run-1'), checkpoints,
    { now, log: new RecordingLogger() });

const pages = () => ({ [SPACE]: Array.from({ length: PAGES }, (_, i) => confluencePage(i + 1, { space: SPACE })) });

describe('TestScopeAcrossCalls', () => {
  it('f4 a large scope loops more until done without fetching twice', async () => {
    const store = new Store(), checkpoints = new SingleCheckpoint(), source = new FakeConfluence(pages());
    const statuses: string[] = [];
    let out;
    for (let call = 0; call < 10; call++) {
      out = await run(source, store, checkpoints, new Call(`call-${call}`, 2));
      statuses.push(out.status);
      if (out.status === 'complete') break;
      expect(checkpoints.state().cursors ?? {}).toEqual({}); // F9: the cursor waits for the whole scope
    }
    expect(statuses.at(-1)).toBe('complete');
    expect(statuses).toContain('more');
    expect(out).toEqual({ status: 'complete', partial: false });
    expect([...source.reads].sort((a, b) => Number(a) - Number(b))).toEqual(Array.from({ length: PAGES }, (_, i) => String(i + 1)));
    expect(checkpoints.state()).not.toHaveProperty('claim');
    expect(Object.keys(checkpoints.state().entries)).toHaveLength(PAGES);
  });

  it('f5 a long retry after saves progress and returns retry', async () => {
    const store = new Store(), checkpoints = new SingleCheckpoint();
    const source = new WaitOnce(pages(), CHECKPOINT_EVERY + 3);
    expect(await run(source, store, checkpoints, new Call('first'))).toEqual({ status: 'retry', retryAfterSeconds: 900 });
    expect(Object.keys(checkpoints.state().entries)).toHaveLength(CHECKPOINT_EVERY + 2);
    expect(checkpoints.state()).not.toHaveProperty('claim');
    expect(await run(source, store, checkpoints, new Call('second'))).toEqual({ status: 'complete', partial: false });
    expect(new Set(source.reads).size).toBe(PAGES);
    expect(source.reads).toHaveLength(PAGES);
  });

  it('f2 a killed call is repaired after its claim expires', async () => {
    const store = new Store(), checkpoints = new SingleCheckpoint();
    await expect(run(new FakeConfluence(pages(), undefined, CHECKPOINT_EVERY + 3), store, checkpoints, new Call('killed'))).rejects.toThrow(Error);
    // D-265: no busy answer. The claim is still live, so the call fails; the child records unsafe writes.
    await expect(run(new FakeConfluence(pages()), store, checkpoints, new Call('early'))).rejects.toBeInstanceOf(CheckpointOwned);

    const later = new Date(NOW.getTime() + 3_600_000);
    const source = new FakeConfluence(pages());
    expect(await run(source, store, checkpoints, new Call('repair'), later)).toEqual({ status: 'complete', partial: false });
    expect(source.reads).not.toContain('1'); // the saved chunk is not fetched again
    const state = checkpoints.state();
    expect(state).not.toHaveProperty('claim');
    for (const [key, entry] of Object.entries<{ body_sha: string }>(state.entries)) { // every stored pair matches the checkpoint
      expect(contentSha(store.text(key)!)).toBe(entry.body_sha);
    }
  });
});
