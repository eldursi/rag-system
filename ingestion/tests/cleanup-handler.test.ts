// Twin of test_cleanup_handler.py: cleanup accepts only its configured source and a live source lock.
import { describe, expect, it, vi } from 'vitest';
import { LockLost } from '../core/source-record.js';
import { handle, type CleanupDeps } from '../handlers/cleanup-removed-content.js';
import { FakeDynamo } from './support/fake-dynamo.js';

const ENV = { SOURCE_NAME: 'gitlab', S3_BUCKET: 'corpus', SYSTEM_STATE_TABLE_NAME: 'control' };
const EVENT = { source: 'gitlab', owner: 'import#run-1' };
const NOW = new Date('2026-12-02T00:00:00Z');
const context = (ms = 120_000) => ({ awsRequestId: 'invocation-1', getRemainingTimeInMillis: () => ms });

function setUp(item: Record<string, unknown> = { lockOwner: 'import#run-1', lockExpiresAt: '2026-12-03T00:00:00Z' }) {
  const dynamo = new FakeDynamo();
  dynamo.items['lock#gitlab'] = { pk: 'lock#gitlab', ...item };
  const cleanup = vi.fn<NonNullable<CleanupDeps['cleanup']>>(async () => ({ status: 'done' as const, unrepaired: 0 }));
  const deps: CleanupDeps = { s3: {} as never, dynamo: { send: dynamo.send }, cleanup };
  return { dynamo, cleanup, deps };
}

describe('CleanupHandlerTest', () => {
  it('checks source owner timeout and passes only configured scopes', async () => {
    const { dynamo, cleanup, deps } = setUp();
    expect(await handle(EVENT, context(), ENV, deps, ['group/configured'], { now: NOW })).toEqual({ status: 'done', unrepaired: 0 });
    const request = cleanup.mock.calls[0]![0];
    expect(request.adapter.projectsOrSpaces).toEqual(['group/configured']);
    expect(request.adapter.documentPrefix('group/project')).toBe('gitlab/group/project/');
    expect(request.limit).toBe(500);
    expect(request.invocation).toBe('invocation-1');
    expect(request.shouldStop()).toBe(false);
    expect(request.expiresAt).toBe('2026-12-02T00:03:00Z');
    await request.assertOwner();
    dynamo.items['lock#gitlab']!.lockOwner = 'import#other';
    await expect(request.assertOwner()).rejects.toBeInstanceOf(LockLost);
  });

  it('a draining lock refuses cleanup', async () => {
    const { cleanup, deps } = setUp({ lockOwner: 'import#run-1', lockExpiresAt: '2026-12-03T00:00:00Z', draining: true });
    await expect(handle(EVENT, context(), ENV, deps, ['g/p'], { now: NOW })).rejects.toBeInstanceOf(LockLost);
    expect(cleanup).not.toHaveBeenCalled();
  });

  it('wrong source and expired lock refuse cleanup', async () => {
    const { dynamo, deps } = setUp({ lockOwner: 'import#run-1', lockExpiresAt: '2026-12-01T00:00:00Z' });
    await expect(handle({ ...EVENT, source: 'confluence' }, context(), ENV, deps, ['g/p'], { now: NOW })).rejects.toThrow('cleanup source must match');
    await expect(handle(EVENT, context(), ENV, deps, ['g/p'], { now: NOW })).rejects.toBeInstanceOf(LockLost);
    for (const value of [undefined, 'not-a-timestamp', 123]) {
      dynamo.items['lock#gitlab']!.lockExpiresAt = value;
      await expect(handle(EVENT, context(), ENV, deps, ['g/p'], { now: NOW }), String(value)).rejects.toBeInstanceOf(LockLost);
    }
  });

  it('timeout margin refuses more work', async () => {
    const { cleanup, deps } = setUp();
    await handle(EVENT, context(60_000), ENV, deps, ['g/p'], { now: NOW });
    const request = cleanup.mock.calls[0]![0];
    expect(request.shouldStop()).toBe(true);
  });

  // Added: the owner must be an import owner with a name, and the lock read is strongly consistent.
  it('an owner without an import name is refused and the lock read is consistent', async () => {
    const { dynamo, deps } = setUp();
    for (const owner of ['import#', 'index#run-1', undefined]) {
      await expect(handle({ ...EVENT, owner }, context(), ENV, deps, ['g/p'], { now: NOW })).rejects.toThrow('cleanup requires an import owner');
    }
    await handle(EVENT, context(), ENV, deps, ['g/p'], { now: NOW });
    expect(dynamo.reads[0]).toEqual({ TableName: 'control', Key: { pk: 'lock#gitlab' }, ConsistentRead: true });
  });

  it('a Confluence cleanup adapter has the Confluence state shape', async () => {
    const { deps, cleanup } = setUp();
    const dynamo = new FakeDynamo();
    dynamo.items['lock#confluence'] = { pk: 'lock#confluence', lockOwner: 'import#run-1', lockExpiresAt: '2026-12-03T00:00:00Z' };
    await handle({ source: 'confluence', owner: 'import#run-1' }, context(), { ...ENV, SOURCE_NAME: 'confluence' },
      { ...deps, dynamo: { send: dynamo.send } }, ['ENG'], { now: NOW });
    const adapter = cleanup.mock.calls[0]![0].adapter;
    expect([adapter.cursorFields, adapter.optionalCursorFields, adapter.keyPrefix, adapter.checkpointPrefix, adapter.documentPrefix('ENG')])
      .toEqual([['spaceId'], ['deprecated'], 'confluence/', 'ingestion-state/confluence/', 'confluence/ENG/']);
  });
});
