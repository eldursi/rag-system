// Twin of test_plan_sync.py. The pure checkpoint planner (`planCheckpoint`) and the next state
// (`finishState`): new, changed and unchanged documents (I1), removal markers, keys per repo, the seen
// rules (unread, pending and held-back keys), withdrawn documents and the cursor rule.
import { describe, expect, it } from 'vitest';
import {
  emptyCheckpoint, encodeCheckpoint, finishState, planCheckpoint,
  type CheckpointPlan, type Cursor, type ExcludedDocument, type ImportCheckpoint, type UnreadableProjectOrSpace,
} from '../core/engine-state.js';
import { documentFor, s3KeyFor, type SourceDoc } from '../core/gitlab-content.js';
import { gitlabDoc as doc } from './support/docs.js';

const keyOf = (path: string, repo = 'r'): string => s3KeyFor(repo, path);

interface PlanOptions {
  readonly extraSeen?: readonly string[];
  readonly unread?: readonly string[];
  readonly pending?: readonly string[];
  readonly excluded?: ReadonlyMap<string, ExcludedDocument>;
  readonly superseded?: readonly string[];
  readonly unreadableProjectsOrSpaces?: ReadonlyMap<string, string>;
}

/** Plan 1 checkpoint: `docs` were listed and fetched, `extraSeen` listed only. */
function planOf(docs: readonly SourceDoc[], prior: ImportCheckpoint, o: PlanOptions = {}): CheckpointPlan {
  const documents = docs.map(documentFor);
  return planCheckpoint({
    prior,
    documents,
    changes: {
      refs: new Map(documents.map((d) => [d.key, d])),
      seenKeys: new Set([...docs.map((d) => s3KeyFor(d.repo, d.path)), ...(o.extraSeen ?? [])]),
      unreadableProjectsOrSpaces: o.unreadableProjectsOrSpaces,
    },
    unread: o.unread ?? [],
    pending: o.pending ?? [],
    excluded: o.excluded ?? new Map(),
    superseded: o.superseded ?? [],
  });
}

interface FinishOptions {
  readonly withdrawnShas?: ReadonlyMap<string, string | null>;
  readonly unreadable?: ReadonlyMap<string, UnreadableProjectOrSpace>;
  readonly cursors?: ReadonlyMap<string, Cursor>;
  readonly priorCursors?: ReadonlyMap<string, Cursor>;
}

const finish = (plan: CheckpointPlan, prior: ImportCheckpoint, o: FinishOptions = {}): ImportCheckpoint =>
  finishState(plan, prior, o.withdrawnShas ?? new Map(), o.unreadable ?? new Map(), o.cursors ?? new Map(), o.priorCursors ?? new Map());

/** The sync state the engine saves after syncing `docs` (from empty by default). */
const stateAfter = (docs: readonly SourceDoc[], prior: ImportCheckpoint = emptyCheckpoint(), extraSeen: readonly string[] = []): ImportCheckpoint =>
  finish(planOf(docs, prior, { extraSeen }), prior);

/** Whether the plan writes or deletes any object. */
const changesAnything = (plan: CheckpointPlan): boolean =>
  plan.sync.docs.some((d) => d.writeBody || d.writeMetadata) || plan.sync.removalMarkers.length > 0 || plan.withdraw.length > 0;

const held = (path: string, projectOrSpace = 'r', version = 'v2'): ExcludedDocument =>
  ({ key: keyOf(path, projectOrSpace), version, reason: 'not UTF-8', projectOrSpace, path });

const one = (record: ExcludedDocument): ReadonlyMap<string, ExcludedDocument> => new Map([[record.key, record]]);

describe('TestPlanCheckpoint', () => {
  it('first run writes everything', () => {
    const plan = planOf([doc('a.md'), doc('b.md')], emptyCheckpoint());
    expect(plan.sync.docs.every((d) => d.writeBody && d.writeMetadata)).toBe(true);
    expect(plan.sync.removalMarkers).toEqual([]);
    expect(changesAnything(plan)).toBe(true);
  });

  it('unchanged doc is skipped', () => {
    const prior = stateAfter([doc('a.md', { body: 'hello' })]);
    const plan = planOf([doc('a.md', { body: 'hello' })], prior);
    expect(plan.sync.docs[0]!.writeBody || plan.sync.docs[0]!.writeMetadata).toBe(false); // I1
    expect(changesAnything(plan)).toBe(false);
  });

  it('unchanged doc gives the same state', () => {
    const prior = stateAfter([doc('a.md', { body: 'hello' })]);
    expect(encodeCheckpoint(stateAfter([doc('a.md', { body: 'hello' })], prior))).toBe(encodeCheckpoint(prior));
  });

  it('cosmetic change is unchanged', () => {
    const prior = stateAfter([doc('a.md', { body: 'hello' })]);
    const plan = planOf([doc('a.md', { body: 'hello   \r\n' })], prior);
    expect(plan.sync.docs[0]!.writeBody || plan.sync.docs[0]!.writeMetadata).toBe(false);
  });

  it('body change rewrites body', () => {
    const prior = stateAfter([doc('a.md', { body: 'hello' })]);
    const plan = planOf([doc('a.md', { body: 'hello world' })], prior);
    expect(plan.sync.docs[0]!.writeBody).toBe(true);
    expect(changesAnything(plan)).toBe(true);
  });

  it('title only change rewrites metadata file not body', () => {
    const prior = stateAfter([doc('a.md', { body: 'b', title: 'Old' })]);
    const d = planOf([doc('a.md', { body: 'b', title: 'New' })], prior).sync.docs[0]!;
    expect(d.writeBody).toBe(false); // identical body bytes: no re-embed
    expect(d.writeMetadata).toBe(true);
  });

  it('deleted doc is marked removed', () => {
    const prior = stateAfter([doc('a.md'), doc('gone.md')]);
    const plan = planOf([doc('a.md')], prior);
    expect(plan.sync.removalMarkers.map((t) => t.label)).toEqual(['gone.md']);
    expect(changesAnything(plan)).toBe(true);
    expect(finish(plan, prior).entries.has(keyOf('gone.md'))).toBe(false);
  });

  it('same path in two repos does not collide', () => {
    const prior = stateAfter([doc('README.md', { repo: 'a' }), doc('README.md', { repo: 'b' })]);
    expect(prior.entries.size).toBe(2);
    // Dropping only repo b's README marks exactly that one removed, not repo a's.
    const plan = planOf([doc('README.md', { repo: 'a' })], prior);
    expect(plan.sync.removalMarkers.map((t) => t.key)).toEqual(['gitlab/b/README.md']);
  });

  it('unfetched but seen doc is not marked removed', () => {
    // A file that exists but was not fetched keeps its stored entry and is never deleted.
    const prior = stateAfter([doc('a.md'), doc('flaky.md')]);
    const flaky = keyOf('flaky.md');
    const plan = planOf([doc('a.md')], prior, { extraSeen: [flaky] });
    expect(plan.sync.removalMarkers).toEqual([]);
    expect(finish(plan, prior).entries.get(flaky)).toEqual(prior.entries.get(flaky));
  });
});

// What counts as still existing, whatever the adapter listed.
describe('TestSeenRules', () => {
  const prior = stateAfter([doc('a.md'), doc('b.md')]);

  it('an unread key is never marked removed', () => {
    const plan = planOf([], prior, { unread: [keyOf('a.md')], extraSeen: [keyOf('b.md')] });
    expect(plan.sync.removalMarkers).toEqual([]);
    expect(finish(plan, prior).entries.has(keyOf('a.md'))).toBe(true);
  });

  it('a pending key is never marked removed', () => {
    const plan = planOf([], prior, { pending: [keyOf('a.md'), keyOf('b.md')] });
    expect(plan.sync.removalMarkers).toEqual([]);
    expect(new Set(finish(plan, prior).entries.keys())).toEqual(new Set([keyOf('a.md'), keyOf('b.md')]));
  });

  it('a held back record the adapter saw is kept', () => {
    const record = held('a.md');
    const plan = planOf([], prior, { extraSeen: [keyOf('a.md'), keyOf('b.md')], excluded: one(record) });
    expect(plan.excluded).toEqual(one(record));
    expect(finish(plan, prior).excluded).toEqual(one(record));
  });

  it('a held back record in a stale scope is kept although not listed', () => {
    const record = held('x.md', 's');
    const plan = planOf([doc('a.md'), doc('b.md')], prior, {
      excluded: one(record), unreadableProjectsOrSpaces: new Map([['s', '503']]),
    });
    expect(plan.seen.has(record.key)).toBe(true);
    expect(plan.excluded).toEqual(one(record));
  });

  it('a held back record listed as a ref is kept', () => {
    // Its change token is unchanged, so the run lists it but does not fetch it again.
    const record = held('a.md');
    const plan = planCheckpoint({
      prior, documents: [], unread: [], pending: [], superseded: [], excluded: one(record),
      changes: { refs: new Map([[record.key, null]]), seenKeys: new Set([keyOf('b.md')]) },
    });
    expect(plan.excluded).toEqual(one(record));
    expect(plan.sync.removalMarkers).toEqual([]);
  });

  it('a held back record nobody lists is dropped', () => {
    const record = held('x.md', 's');
    const plan = planOf([doc('a.md'), doc('b.md')], prior, { excluded: one(record) });
    expect(plan.excluded).toEqual(new Map());
    expect(finish(plan, prior).excluded).toEqual(new Map());
  });

  it('a stored document held back now is withdrawn', () => {
    const record = held('a.md');
    const plan = planOf([doc('b.md')], prior, { extraSeen: [record.key], excluded: one(record), superseded: [record.key] });
    expect(plan.withdraw).toEqual([record.key]);
    expect(plan.sync.removalMarkers).toEqual([]);
  });

  it('a new document held back is not withdrawn', () => {
    const record = held('new.md');
    const plan = planOf([doc('a.md'), doc('b.md')], prior, { extraSeen: [record.key], excluded: one(record), superseded: [record.key] });
    expect(plan.withdraw).toEqual([]);
    expect(finish(plan, prior).entries.has(record.key)).toBe(false);
  });
});

describe('TestFinishState', () => {
  it('a withdrawn entry takes the new metadata sha', () => {
    const prior = stateAfter([doc('a.md', { ids: [{ kind: 'route', value: '/x' }] })]);
    const a = keyOf('a.md');
    const plan = planOf([], prior, { extraSeen: [a], excluded: one(held('a.md')), superseded: [a] });
    const entry = finish(plan, prior, { withdrawnShas: new Map([[a, 'new-sha']]) }).entries.get(a)!;
    expect(entry.metadataSha).toBe('new-sha');
    expect(entry.bodySha).toBe(prior.entries.get(a)!.bodySha);
  });

  it('a withdrawn entry without a stored metadata file keeps its metadata sha', () => {
    const prior = stateAfter([doc('a.md')]);
    const a = keyOf('a.md');
    const plan = planOf([], prior, { extraSeen: [a], superseded: [a] });
    expect(finish(plan, prior, { withdrawnShas: new Map([[a, null]]) }).entries.get(a)!.metadataSha)
      .toBe(prior.entries.get(a)!.metadataSha);
  });

  it('the stale records are carried', () => {
    const unreadable = new Map([['s', { projectOrSpace: 's', reason: '503', lastGoodSync: '2026-11-30T03:00:00Z' }]]);
    expect(finish(planOf([], emptyCheckpoint()), emptyCheckpoint(), { unreadable }).unreadable).toEqual(unreadable);
  });
});

describe('TestCursorRule', () => {
  const NEW: Cursor = { sha: 'new' };
  const OLD: Cursor = { sha: 'old' };

  const cursorsAfter = (o: { unread?: string[]; pending?: string[]; priorCursors?: ReadonlyMap<string, Cursor> } = {}) => {
    const plan = planOf([doc('a.md')], emptyCheckpoint(), { unread: o.unread, pending: o.pending });
    return finish(plan, emptyCheckpoint(), {
      cursors: new Map([['gitlab/r/', NEW], ['gitlab/s/', NEW]]), priorCursors: o.priorCursors,
    }).cursors;
  };

  it('a scope with nothing held takes its new cursor', () => {
    expect(cursorsAfter()).toEqual(new Map([['gitlab/r/', NEW], ['gitlab/s/', NEW]]));
  });

  it('a scope with an unread key keeps its prior cursor', () => {
    const cursors = cursorsAfter({ unread: [keyOf('b.md')], priorCursors: new Map([['gitlab/r/', OLD]]) });
    expect(cursors).toEqual(new Map([['gitlab/r/', OLD], ['gitlab/s/', NEW]]));
  });

  it('a scope with an unread key and no prior cursor has none', () => {
    expect(cursorsAfter({ unread: [keyOf('b.md')] })).toEqual(new Map([['gitlab/s/', NEW]]));
  });

  it('a scope with a pending key keeps its prior cursor', () => {
    const cursors = cursorsAfter({ pending: [keyOf('b.md', 's')], priorCursors: new Map([['gitlab/s/', OLD]]) });
    expect(cursors).toEqual(new Map([['gitlab/r/', NEW], ['gitlab/s/', OLD]]));
  });

  it('a scope absent from the new cursors loses its cursor', () => {
    const plan = planOf([doc('a.md')], emptyCheckpoint());
    expect(finish(plan, emptyCheckpoint(), { priorCursors: new Map([['gitlab/r/', OLD]]) }).cursors).toEqual(new Map());
  });
});
