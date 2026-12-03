// Twin of test_import_concurrency.py: acceptance 5 and spec 9.7. The result does not depend on concurrency or
// on how many executions it takes. The ImportSource Map gives each project or space its own item, so
// concurrency changes only the order in which calls on different projects or spaces interleave. Each call here
// stops at its first checkpoint (the time margin), so every project or space needs several calls. Concurrency
// 1, 3 and 5 must leave the same corpus and checkpoints (F15). An execution can still end early (its 12 h
// timeout, or the 25,000-event history backstop): a project or space it left unfinished resumes from its
// checkpoint in the next execution and ends with the same corpus as 1 long run.
import { describe, expect, it } from 'vitest';
import { GitLabAdapter } from '../core/gitlab-adapter.js';
import type { GitLabFile } from '../core/gitlab-source.js';
import type { SourceDoc } from '../core/gitlab-content.js';
import { CHECKPOINT_EVERY, importCall, type WorkerResult } from '../core/import-worker.js';
import { WaitRequired } from '../core/retry.js';
import { Call, HeldLock } from './support/calls.js';
import { FakeGitLab, gitlabDoc } from './support/sources.js';
import { RecordingLogger, ScopeCheckpoints, Store } from './support/stores.js';

const PROJECTS = ['team/a', 'team/b', 'team/c', 'team/d', 'team/e', 'team/f'];
const SHARED = { kind: 'route', value: '/shared' };

function corpus(): SourceDoc[] {
  const docs: SourceDoc[] = [];
  PROJECTS.forEach((project, n) => {
    for (let i = 0; i < CHECKPOINT_EVERY * (1 + 2 * (n % 3)) + 3; i++) { // 1, 3 or 5 full chunks and a bit per project
      const ids = i === 0 && n < 2 ? [SHARED] : (i % 7 === 0 ? [{ kind: 'route', value: `/${project}/${i}` }] : []);
      docs.push(gitlabDoc(`doc-${i}.md`, { repo: project, body: `${project} ${i}`, ids }));
    }
  });
  return docs;
}

/** Injected faults: the 1st read in `crash` kills its Lambda call; the 1st read in `limited` gets a long Retry-After. */
class Faulty extends FakeGitLab {
  constructor(docs: readonly SourceDoc[], private crash: string | null = null, private limited: string | null = null) {
    super(docs);
  }

  override async readFile(file: GitLabFile) {
    if (file.repo === this.crash) {
      this.crash = null;
      throw new Error('Lambda killed');
    }
    if (file.repo === this.limited) {
      this.limited = null;
      throw new WaitRequired(900);
    }
    return super.readFile(file);
  }
}

type Outcome = WorkerResult['status'] | 'unsafe' | 'unfinished';

class World {
  readonly store = new Store();
  readonly checkpoints = new ScopeCheckpoints();
  readonly wiring: { adapter: GitLabAdapter; store: Store };
  calls = 0;
  now: Date | undefined;

  constructor(source: FakeGitLab = new FakeGitLab(corpus())) {
    this.wiring = { adapter: new GitLabAdapter(source), store: this.store };
  }

  async call(projectOrSpace: string): Promise<{ status: Outcome }> {
    this.calls += 1;
    const event = { source: 'gitlab', projectOrSpace, owner: 'import#run' };
    try {
      return await importCall(event, new Call(`call-${this.calls}`, 1), 'gitlab', this.wiring, new HeldLock('import#run'), this.checkpoints,
        { now: this.now, log: new RecordingLogger() });
    } catch (e) {
      if (e instanceof Error && e.message === 'Lambda killed') return { status: 'unsafe' }; // the child ends `unsafe` (ReturnUnsafeWrites)
      throw e;
    }
  }

  /**
   * 1 execution: the Map with `concurrency` children in flight, calls interleaved. A child loops on `more`
   * and `retry` (its Retry-After wait) and ends on `complete`, `failed` or `unsafe`. The execution can end
   * early: `itemCalls` stops each child after that many calls, `budget` stops the whole execution after that
   * many calls. A child stopped early is `unfinished`; it sends no request.
   */
  async run(concurrency: number, { itemCalls, budget }: { itemCalls?: number; budget?: number } = {}): Promise<Record<string, Outcome>> {
    const waiting = [...PROJECTS];
    let active: string[] = [];
    const outcomes: Record<string, Outcome> = {};
    const made: Record<string, number> = {};
    let calls = 0;
    while (waiting.length > 0 || active.length > 0) {
      while (waiting.length > 0 && active.length < concurrency) active.push(waiting.shift()!);
      for (const scope of [...active]) {
        if (budget !== undefined && calls >= budget) { // the execution ended: no more worker calls
          outcomes[scope] = 'unfinished';
          active = active.filter((s) => s !== scope);
          continue;
        }
        calls += 1;
        const out = await this.call(scope);
        made[scope] = (made[scope] ?? 0) + 1;
        if (['complete', 'failed', 'unsafe'].includes(out.status)) outcomes[scope] = out.status;
        else if (!['more', 'retry'].includes(out.status)) throw new Error(`not a worker status: ${JSON.stringify(out)}`);
        else if (itemCalls !== undefined && made[scope]! >= itemCalls) outcomes[scope] = 'unfinished';
        else continue;
        active = active.filter((s) => s !== scope);
      }
    }
    return outcomes;
  }

  snapshot(): { objects: [string, string][]; checkpoints: [string, string][] } {
    return {
      objects: [...this.store.objects].sort(),
      checkpoints: [...this.checkpoints.objects].map(([scope, { body }]): [string, string] => [scope, body]).sort(),
    };
  }
}

describe('TestConcurrencyGivesTheSameResult', () => {
  it('concurrency 1 3 and 5 give the same corpus checkpoints', async () => {
    const results: Record<number, ReturnType<World['snapshot']>> = {};
    for (const concurrency of [1, 3, 5]) {
      const world = new World();
      expect(new Set(Object.values(await world.run(concurrency)))).toEqual(new Set(['complete']));
      results[concurrency] = world.snapshot();
    }
    expect(results[3]).toEqual(results[1]);
    expect(results[5]).toEqual(results[1]);
  });

  it('two projects with one identifier keep both documents', async () => {
    const world = new World();
    await world.run(3);
    for (const key of ['gitlab/team/a/doc-0.md', 'gitlab/team/b/doc-0.md']) {
      expect(world.store.has(key)).toBe(true);
      expect(world.store.has(`${key}.metadata.json`)).toBe(true);
    }
  });
});

describe('TestFailureInjection', () => {
  it.each([1, 3, 5])('concurrency %i with a killed scope and a 429 scope end like a clean run', async (concurrency) => {
    const clean = new World();
    await clean.run(1);
    const world = new World(new Faulty(corpus(), 'team/b', 'team/c'));
    world.now = new Date('2026-12-02T00:00:00Z');
    const first = await world.run(concurrency);
    expect(first['team/b']).toBe('unsafe'); // no request this execution; others still ran
    expect(first['team/c']).toBe('complete'); // the wait resumed in the same run
    expect(new Set(Object.entries(first).filter(([s]) => s !== 'team/b').map(([, o]) => o))).toEqual(new Set(['complete']));
    world.now = new Date(world.now.getTime() + 3_600_000); // the next run: the killed call's claim has expired
    expect(new Set(Object.values(await world.run(concurrency)))).toEqual(new Set(['complete']));
    expect(world.snapshot()).toEqual(clean.snapshot());
  });
});

describe('TestProgressAcrossExecutions', () => {
  it('a project unfinished when its execution ends completes in a later execution with the same corpus', async () => {
    const longRun = new World();
    await longRun.run(1);

    const capped = new World();
    const outcomes: Record<string, Outcome>[] = [];
    for (let i = 0; i < 3; i++) outcomes.push(await capped.run(2, { itemCalls: 2 }));
    // team/c needs 6 calls (5 full chunks, then the last 3 documents): unfinished twice, complete in the 3rd run.
    expect(outcomes.map((o) => o['team/c'])).toEqual(['unfinished', 'unfinished', 'complete']);
    expect(new Set(Object.values(outcomes[2]!))).toEqual(new Set(['complete']));
    expect(capped.snapshot()).toEqual(longRun.snapshot());
  });
});

describe('TestExecutionsThatEndEarly', () => {
  // An execution that ends early (timeout or history backstop) sends no request; the next schedule starts the
  // allowlist again, in order. Progress is kept per project or space, so one finished once costs 1 call
  // afterwards (its HEAD is unchanged). The tail is not starved while 1 run can afford 1 call per project or
  // space plus some new work: here 6 projects or spaces need 24 calls in all, and each run affords 8.
  it('repeated executions that end early complete every project with the same corpus', async () => {
    const reference = new World();
    await reference.run(3);
    const world = new World();
    const history: string[][] = [];
    for (let i = 0; i < 10; i++) {
      const outcomes = await world.run(3, { budget: 8 });
      history.push(Object.entries(outcomes).filter(([, o]) => o === 'complete').map(([s]) => s).sort());
      if (history.at(-1)!.length === PROJECTS.length) break;
    }
    expect(history.at(-1)).toEqual([...PROJECTS].sort());
    expect(history.length).toBeGreaterThan(1); // the first execution ended early
    expect(history[0]).not.toContain('team/f'); // the tail waited, then finished in a later run
    expect(world.snapshot()).toEqual(reference.snapshot());
  });

  it('the capacity limit a run that cannot afford 1 call per scope starves the tail', async () => {
    // Not a scheduling defect: below 1 call per project or space per run, no order helps. The source then
    // reports no request on every run, so its freshness alarm fires (D-27). 6 projects or spaces, 5 calls per run.
    const world = new World();
    let outcomes: Record<string, Outcome> = {};
    for (let i = 0; i < 12; i++) outcomes = await world.run(3, { budget: 5 });
    expect(outcomes['team/f']).toBe('unfinished');
  });
});
