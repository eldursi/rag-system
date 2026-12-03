// The importer part of test_lambda_entry_points.py (the acceptance, finalisation and consumer parts are
// ticket 03's): the Lambda bodies of the cleanup and of both importers, with the AWS clients replaced. Each
// environment holds exactly the variables the construct sets (infra/constructs/cleanup-source-construct.ts,
// source-import-construct.ts), so a body that read any other variable would fail here. The decisions behind
// each body are tested in their own files; these tests cover the wiring only.
import { describe, expect, it, vi } from 'vitest';
import { loadAllowlist } from '../aws/allowlist.js';
import { run as runCleanup, type CleanupDeps } from '../handlers/cleanup-removed-content.js';
import { runImport, workerRetry } from '../handlers/run-import.js';
import { TIME_MARGIN_MS } from '../core/import-worker.js';
import { HttpError, WaitRequired } from '../core/retry.js';
import { LockLost } from '../core/source-record.js';
import type { ImportEvent, Wiring } from '../core/import-worker.js';
import { FakeDynamo } from './support/fake-dynamo.js';
import { FakeS3 } from './support/fake-s3.js';

describe('TestCleanupEntryPoint', () => {
  it('the source allowlist reaches the cleanup', async () => {
    const dynamo = new FakeDynamo();
    dynamo.items['lock#gitlab'] = { pk: 'lock#gitlab', lockOwner: 'import#exec-1', lockExpiresAt: '2999-01-01T00:00:00Z' };
    const env = { SOURCE_NAME: 'gitlab', S3_BUCKET: 'corpus', SYSTEM_STATE_TABLE_NAME: 'control' };
    const context = { awsRequestId: 'invocation-1', getRemainingTimeInMillis: () => 600_000 };
    const regions: string[] = [];
    const allowlist = vi.fn<typeof loadAllowlist>(() => ['group/project']);
    const cleanup = vi.fn<NonNullable<CleanupDeps['cleanup']>>(async () => ({ status: 'done' as const, unrepaired: 0 }));
    const out = await runCleanup({ source: 'gitlab', owner: 'import#exec-1' }, context, env, {
      loadAllowlist: allowlist,
      createClients: (region) => {
        regions.push(region);
        return { s3: new FakeS3(), dynamo: { send: dynamo.send } };
      },
      cleanup,
    });
    expect(out).toEqual({ status: 'done', unrepaired: 0 });
    expect(allowlist).toHaveBeenCalledOnce();
    expect(allowlist.mock.calls[0]![0]).toBe('allowed-projects.json');
    expect(cleanup.mock.calls[0]![0].adapter.projectsOrSpaces).toEqual(['group/project']);
    expect(regions).toEqual(['eu-west-1']);
  });

  // Added: the Confluence cleanup reads the space list.
  it('the Confluence cleanup reads allowed-spaces.json', async () => {
    const allowlist = vi.fn(() => ['ENG']);
    const dynamo = new FakeDynamo();
    dynamo.items['lock#confluence'] = { pk: 'lock#confluence', lockOwner: 'import#e', lockExpiresAt: '2999-01-01T00:00:00Z' };
    await runCleanup({ source: 'confluence', owner: 'import#e' }, { awsRequestId: 'i', getRemainingTimeInMillis: () => 600_000 },
      { SOURCE_NAME: 'confluence', S3_BUCKET: 'corpus', SYSTEM_STATE_TABLE_NAME: 'control', AWS_REGION: 'eu-central-1', LAMBDA_TASK_ROOT: '/var/task' },
      { loadAllowlist: allowlist, createClients: () => ({ s3: new FakeS3(), dynamo: { send: dynamo.send } }), cleanup: async () => ({ status: 'done', unrepaired: 0 }) });
    expect(allowlist).toHaveBeenCalledWith('allowed-spaces.json', '/var/task');
  });
});

describe('TestImporterEntryPoint', () => {
  // `run-import.ts`, the body of both importers' handler.
  it('1 import batch gets the configured table bucket source and last sync', async () => {
    const dynamo = new FakeDynamo();
    dynamo.items['source#gitlab'] = { pk: 'source#gitlab', snapshotCapturedAt: '2026-12-01T03:00:00Z' };
    const s3 = new FakeS3();
    const env = {
      S3_BUCKET: 'corpus', SOURCE_NAME: 'gitlab', SYSTEM_STATE_TABLE_NAME: 'control', REQUESTS_PER_MINUTE: '200', CONCURRENCY: '4',
    };
    const built: unknown[] = [];
    const wiring = { adapter: {} as never, store: {} as never } satisfies Wiring<never>;
    const event: ImportEvent = { source: 'gitlab', projectOrSpace: 'group/project', owner: 'import#exec-1' };
    const context = { awsRequestId: 'x', getRemainingTimeInMillis: () => 600_000 };
    const importCall = vi.fn(async () => ({ status: 'complete' as const, partial: false }));
    const out = await runImport(event, context, env, async (input) => {
      built.push(input);
      return wiring;
    }, { createClients: () => ({ s3, dynamo: { send: dynamo.send }, secrets: {} as never }), importCall });
    expect(out).toEqual({ status: 'complete', partial: false });
    const [calledEvent, calledContext, source, calledWiring, lock, checkpoints, options] = importCall.mock.calls[0]! as unknown as [
      ImportEvent, unknown, string, unknown, { holder(s: string): Promise<unknown> }, { read(n: string): Promise<unknown> }, { lastSync: string; retry: unknown },
    ];
    expect([calledEvent, calledContext, source, calledWiring]).toEqual([event, context, 'gitlab', wiring]);
    expect(await lock.holder('gitlab')).toEqual({}); // the configured control table
    expect(await checkpoints.read('group/project')).toEqual({ body: null, etag: null });
    expect(s3.gets).toEqual([{ Bucket: 'corpus', Key: 'ingestion-state/gitlab/scopes/group%2Fproject.json' }]);
    expect(options.lastSync).toBe('2026-12-01T03:00:00Z');
    expect(options.retry).toBe((built[0] as { retry: unknown }).retry);
  });

  // Added: the rate of the call is REQUESTS_PER_MINUTE / CONCURRENCY (spec 3.4).
  it('the call paces its requests at the configured rate divided by the concurrency', async () => {
    const dynamo = new FakeDynamo();
    let interval = 0;
    await runImport({}, { awsRequestId: 'x', getRemainingTimeInMillis: () => 600_000 }, {
      S3_BUCKET: 'c', SOURCE_NAME: 'gitlab', SYSTEM_STATE_TABLE_NAME: 'control', REQUESTS_PER_MINUTE: '200', CONCURRENCY: '4',
    }, async ({ retry }) => {
      interval = retry.intervalSeconds;
      return { adapter: {} as never, store: {} as never };
    }, { createClients: () => ({ s3: new FakeS3(), dynamo: { send: dynamo.send }, secrets: {} as never }), importCall: async () => ({ status: 'more' }) });
    expect(interval).toBeCloseTo(60 / 50);
  });
});

describe('TestImporterEntryPointDefaults', () => {
  const ENV = { S3_BUCKET: 'corpus', SOURCE_NAME: 'gitlab', SYSTEM_STATE_TABLE_NAME: 'control', REQUESTS_PER_MINUTE: '200' };
  const context = { awsRequestId: 'x', getRemainingTimeInMillis: () => 600_000 };

  // Added: with no injected clients the handler builds the real SDK clients (no request is sent here).
  it('the real clients are built when none are injected', async () => {
    await expect(runImport({}, context, ENV, async ({ s3, secrets }) => {
      expect([typeof s3.send, typeof secrets.send]).toEqual(['function', 'function']);
      throw new Error('stop after the clients');
    })).rejects.toThrow('stop after the clients');
  });

  // Added: the real worker refuses a call whose owner does not hold the lock, before any write.
  it('the real worker refuses a call that does not hold the lock and writes nothing', async () => {
    const dynamo = new FakeDynamo();
    dynamo.items['lock#gitlab'] = { pk: 'lock#gitlab', lockOwner: 'import#other', lockExpiresAt: '2999-01-01T00:00:00Z' };
    const s3 = new FakeS3();
    const wiring = { adapter: { projectsOrSpaces: ['group/project'] } as never, store: {} as never } satisfies Wiring<never>;
    await expect(runImport({ source: 'gitlab', projectOrSpace: 'group/project', owner: 'import#exec-1' }, context, ENV, async () => wiring, {
      createClients: () => ({ s3, dynamo: { send: dynamo.send }, secrets: {} as never }),
    })).rejects.toBeInstanceOf(LockLost);
    expect(s3.gets).toEqual([]); // not even the checkpoint is read
  });

  // Added: a Retry-After longer than the time left before the margin goes back to Step Functions.
  it('a retry after longer than the time left before the margin is handed back', async () => {
    const retry = workerRetry({ REQUESTS_PER_MINUTE: '6000' }, { getRemainingTimeInMillis: () => TIME_MARGIN_MS + 10_000 });
    const rateLimited = () => Promise.reject(new HttpError(429, 'https://x', new Headers({ 'retry-after': '30' })));
    await expect(retry.call(rateLimited)).rejects.toBeInstanceOf(WaitRequired);
  });
});
