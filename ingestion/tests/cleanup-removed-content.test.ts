// Twin of test_cleanup_removed_content.py: removed-project-or-space cleanup is bounded, resumable and never
// touches a configured project or space.
import { beforeEach, describe, expect, it } from 'vitest';
import { CheckpointConflict, type CleanupCheckpointStore, type StoredCheckpoint } from '../core/checkpoint-claim.js';
import { CleanupUnsafe, cleanupRemovedContent, type CleanupAdapter } from '../core/cleanup-removed-content.js';
import { encodeCheckpoint, emptyCheckpoint, type StateEntry } from '../core/engine-state.js';
import { Store } from './support/stores.js';

const NOW = new Date('2026-12-02T00:00:00Z');

const adapter = (): CleanupAdapter & { projectsOrSpaces: string[] } => ({
  name: 'gitlab',
  checkpointPrefix: 'ingestion-state/gitlab/',
  keyPrefix: 'gitlab/',
  cursorFields: ['sha'],
  optionalCursorFields: [],
  projectsOrSpaces: ['group/kept'],
  documentPrefix: (name) => `gitlab/${name}/`,
});

class Checkpoints implements CleanupCheckpointStore {
  data: Map<string, { body: string; etag: string }>;
  failWriteAfter: number | null = null;
  writes = 0;

  constructor(data: Record<string, string>) {
    this.data = new Map(Object.entries(data).map(([name, body]) => [name, { body, etag: '"1"' }]));
  }

  async *listProjectsOrSpaces(): AsyncGenerator<string> {
    yield* [...this.data.keys()];
  }

  async read(name: string): Promise<StoredCheckpoint> {
    const found = this.data.get(name);
    return { body: found?.body ?? null, etag: found?.etag ?? null };
  }

  async write(name: string, body: string, etag: string | null): Promise<string> {
    this.writes += 1;
    if (this.writes === this.failWriteAfter) throw new Error('lost write');
    expect(this.data.get(name)!.etag).toBe(etag);
    const next = `"${this.writes + 1}"`;
    this.data.set(name, { body, etag: next });
    return next;
  }

  async delete(name: string, etag: string): Promise<void> {
    expect(this.data.get(name)!.etag).toBe(etag);
    this.data.delete(name);
  }
}

const state = (...keys: string[]): string => encodeCheckpoint({
  ...emptyCheckpoint(),
  entries: new Map(keys.map((key): [string, StateEntry] => [key, { key, bodySha: 'body', metadataSha: 'metadata', version: '', label: '', parent: '' }])),
});

const withField = (text: string, name: string, value: unknown): string => JSON.stringify({ ...JSON.parse(text), [name]: value });
const torn = (key: string): string => withField(state(key), 'claim', { invocation: 'crashed', expiresAt: '2026-12-01T00:00:00Z', inFlight: [key] });

describe('CleanupTest', () => {
  let a: ReturnType<typeof adapter>;
  let objects: Store;
  let ownerChecks: number;

  beforeEach(() => {
    a = adapter();
    objects = new Store();
    ownerChecks = 0;
  });

  const clean = (checkpoints: CleanupCheckpointStore, o: { limit?: number; shouldStop?: () => boolean; now?: Date; invocation?: string } = {}) =>
    cleanupRemovedContent({
      adapter: a, checkpoints, objects, assertOwner: async () => { ownerChecks += 1; }, limit: o.limit ?? 500,
      shouldStop: o.shouldStop ?? (() => false), invocation: o.invocation ?? 'cleanup-invocation', expiresAt: '2030-01-01T00:00:00Z', now: o.now ?? NOW,
    });

  it('configured scope untouched and removed scope deletes only its rows', async () => {
    const removed = 'gitlab/group/removed/a.md', kept = 'gitlab/group/kept/a.md';
    const checkpoints = new Checkpoints({ 'group/removed': state(removed), 'group/kept': state(kept) });
    for (const key of [removed, kept]) {
      objects.objects.set(key, 'body');
      objects.objects.set(`${key}.metadata.json`, 'metadata');
    }
    expect(await clean(checkpoints)).toEqual({ status: 'done', unrepaired: 0 });
    expect(checkpoints.data.has('group/removed')).toBe(false);
    expect(checkpoints.data.has('group/kept')).toBe(true);
    expect(objects.deletes).toEqual([`${removed}.metadata.json`, removed, 'ingestion-state/gitlab/listings/group%2Fremoved.json']);
    expect(objects.has(kept)).toBe(true);
    expect(ownerChecks).toBeGreaterThan(0);
  });

  it('bounded cleanup resumes and keeps extra checkpoint fields', async () => {
    const keys = [0, 1, 2].map((i) => `gitlab/group/removed/${i}.md`);
    const checkpoints = new Checkpoints({ 'group/removed': withField(state(...keys), 'continuation', { page: 'next' }) });
    expect(await clean(checkpoints, { limit: 2 })).toEqual({ status: 'more', unrepaired: 0 });
    const rest = JSON.parse(checkpoints.data.get('group/removed')!.body);
    expect(Object.keys(rest.entries)).toEqual([keys[2]]);
    expect(rest.continuation).toEqual({ page: 'next' });
    expect(await clean(checkpoints, { limit: 2 })).toEqual({ status: 'done', unrepaired: 0 });
    expect(checkpoints.data.has('group/removed')).toBe(false);
  });

  it("a removed scope's saved listing is deleted with its checkpoint", async () => {
    const checkpoints = new Checkpoints({ 'group/removed': state('gitlab/group/removed/a.md') });
    expect(await clean(checkpoints)).toEqual({ status: 'done', unrepaired: 0 });
    expect(objects.deletes).toContain('ingestion-state/gitlab/listings/group%2Fremoved.json');
  });

  it('a configured scope left with a claim is counted unrepaired and untouched', async () => {
    const checkpoints = new Checkpoints({ 'group/kept': torn('gitlab/group/kept/a.md'), 'group/kept2': state('gitlab/group/kept2/a.md') });
    a.projectsOrSpaces = ['group/kept', 'group/kept2'];
    expect(await clean(checkpoints)).toEqual({ status: 'done', unrepaired: 1 });
  });

  it('crash before checkpoint repeats at most one batch', async () => {
    const keys = [0, 1, 2].map((i) => `gitlab/group/removed/${i}.md`);
    const checkpoints = new Checkpoints({ 'group/removed': state(...keys) });
    checkpoints.failWriteAfter = 3; // Claim, mark the batch in flight, then lose the checkpoint write.
    await expect(clean(checkpoints, { limit: 2 })).rejects.toThrow('lost write');
    checkpoints.failWriteAfter = null;
    // The crashed call's claim is live until 2030: another call deletes nothing and says `more`.
    const deletes = [...objects.deletes];
    expect(await clean(checkpoints, { limit: 2, invocation: 'second' })).toEqual({ status: 'more', unrepaired: 0 });
    expect(objects.deletes).toEqual(deletes);
    // After its expiry the claim belongs to a stopped call (spec 9.1.3): repair, then go on.
    const later = new Date('2031-01-01T00:00:00Z');
    expect(await clean(checkpoints, { limit: 2, invocation: 'third', now: later })).toEqual({ status: 'done', unrepaired: 0 });
    expect(objects.deletes.filter((k) => k === keys[0])).toHaveLength(2); // the lost batch repeats once, in the repair
    expect(objects.deletes.filter((k) => k === keys[2])).toHaveLength(1);
    expect((await checkpoints.read('group/removed')).body).toBeNull();
  });

  it('an invalid claim or a foreign key refuses cleanup before deleting', async () => {
    const key = 'gitlab/group/removed/a.md';
    const malformed = withField(state(key), 'claim', { invocation: 'old', expiresAt: '2000-01-01T00:00:00Z' }); // no inFlight
    for (const [body, name] of [[malformed, 'CheckpointInvalid'], [state('gitlab/group/kept/a.md'), 'CleanupUnsafe']] as const) {
      await expect(clean(new Checkpoints({ 'group/removed': body }))).rejects.toMatchObject({ name });
      expect(objects.deletes).toEqual([]);
    }
    expect(new CleanupUnsafe('x').name).toBe('CleanupUnsafe');
  });

  it('time margin stops without deleting', async () => {
    const checkpoints = new Checkpoints({ 'group/removed': state('gitlab/group/removed/a.md') });
    expect(await clean(checkpoints, { shouldStop: () => true })).toEqual({ status: 'more', unrepaired: 0 });
    expect(objects.deletes).toEqual([]);
  });

  it('cleanup can stop before a claimed configured scope', async () => {
    const checkpoints = new Checkpoints({
      'group/removed': state('gitlab/group/removed/a.md', 'gitlab/group/removed/b.md'), 'group/kept': torn('gitlab/group/kept/a.md'),
    });
    expect(await clean(checkpoints, { limit: 1 })).toEqual({ status: 'more', unrepaired: 0 });
    expect(JSON.parse(checkpoints.data.get('group/kept')!.body)).toHaveProperty('claim');
  });

  it('time margin stops before requesting the next scope', async () => {
    class Paged extends Checkpoints {
      override async *listProjectsOrSpaces(): AsyncGenerator<string> {
        yield 'group/kept';
        throw new Error('must not fetch the next page');
      }
    }
    const answers = [false, true];
    expect(await clean(new Paged({}), { shouldStop: () => answers.shift()! })).toEqual({ status: 'more', unrepaired: 0 });
  });

  it('removed scope cursor is valid', async () => {
    const raw = withField(state('gitlab/group/removed/a.md'), 'cursors', { 'gitlab/group/removed/': { sha: 'abc' } });
    const checkpoints = new Checkpoints({ 'group/removed': raw });
    expect(await clean(checkpoints)).toEqual({ status: 'done', unrepaired: 0 });
    expect(checkpoints.data.has('group/removed')).toBe(false);
  });

  it('competing claim stops cleanup before any deletion', async () => {
    class Racing extends Checkpoints {
      override async write(name: string): Promise<string> {
        throw new CheckpointConflict(name);
      }
    }
    await expect(clean(new Racing({ 'group/removed': state('gitlab/group/removed/a.md') }))).rejects.toBeInstanceOf(CheckpointConflict);
    expect(objects.deletes).toEqual([]);
  });

  // Added: a removed scope that is gone between the list and the read is skipped.
  it('a checkpoint deleted after it was listed is skipped', async () => {
    class Vanishing extends Checkpoints {
      override async read(): Promise<StoredCheckpoint> {
        return { body: null, etag: null };
      }
    }
    expect(await clean(new Vanishing({ 'group/removed': state('gitlab/group/removed/a.md') }))).toEqual({ status: 'done', unrepaired: 0 });
    expect(objects.deletes).toEqual([]);
  });
});
