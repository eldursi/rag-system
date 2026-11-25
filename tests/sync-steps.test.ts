// Design 69 v5.3, slice 69a: the shared sync builders (infra/constructs/sync-steps.ts), run through
// the ASL simulator. The branch is built inside a bare Parallel in a test stack; ExportAll itself
// (slice 69c) is not built yet and nothing here is wired into RagIngestionStack.
import { describe, it, expect } from 'vitest';
import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { DefinitionBody, Parallel, StateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import { exportBranch } from '../infra/constructs/sync-steps.js';
import { definitions, simulate, TaskFailure, type AslDefinition, type TaskCall } from './support/asl-simulator.js';

const SOURCES = ['gitlab', 'confluence'] as const;
const EXPORT = { exportComplete: true, snapshotCapturedAt: '2026-11-19T03:00:04.123Z', quarantined: 0, stale: 0 };
const BATCHES = [0, 1, 2].map((index) => ({ index, scopes: [`scope-${index}`] }));

function exportsDefinition(): AslDefinition {
  const stack = new Stack(new App(), 'SyncStepsTest', { env: { account: '111111111111', region: 'eu-west-1' } });
  const topic = new Topic(stack, 'Ops');
  const exports = new Parallel(stack, 'Exports');
  for (const source of SOURCES) {
    const exportFn = LambdaFunction.fromFunctionArn(stack, `Fn-${source}`, `arn:aws:lambda:eu-west-1:111111111111:function:${source}`);
    exports.branch(exportBranch(stack, { source, exportFn, topic }));
  }
  new StateMachine(stack, 'Machine', { definitionBody: DefinitionBody.fromChainable(exports) });
  return Object.values(definitions(Template.fromStack(stack)))[0]!;
}
const DEF = exportsDefinition();

// A green exporter; `override` replaces the answer of 1 state (throw a TaskFailure to fail it).
function exporter(override: (call: TaskCall) => unknown = () => undefined) {
  return (call: TaskCall): unknown => {
    const answer = override(call);
    if (answer !== undefined) return answer;
    const kind = call.state.replace(/-(gitlab|confluence)$/, '');
    const input = call.input as { index?: number };
    if (kind === 'AddLock') return { acquired: true, batches: BATCHES };
    if (kind === 'ExportBatch') return { index: input.index, complete: true, quarantined: 0, stale: 0 };
    if (kind === 'Summarise') return { outcome: 'ok', export: EXPORT };
    if (kind === 'RemoveLock' || kind === 'ReleaseLockOnFailure') return { released: true };
    return {};
  };
}
const callsTo = (calls: TaskCall[], state: string) => calls.filter((c) => c.state === state);

describe('exportBranch (design 69 v5.3, section 4.2)', () => {
  it('both sources ok: plan, every batch in order, summarise, remove the lock, no email', () => {
    const run = simulate(DEF, exporter());
    expect(run.status).toBe('SUCCEEDED');
    expect(run.output).toEqual(SOURCES.map((source) => ({ source, outcome: 'ok', export: EXPORT })));
    expect(run.calls.filter((c) => c.state.startsWith('NotifyFailure-'))).toEqual([]);

    const owner = 'export#exec-1';
    expect(callsTo(run.calls, 'AddLock-gitlab')[0]!.input).toEqual({ action: 'acquire', owner, source: 'gitlab', plan: true });
    expect(callsTo(run.calls, 'ExportBatch-gitlab').map((c) => c.input))
      .toEqual(BATCHES.map((b) => ({ action: 'exportBatch', owner, source: 'gitlab', ...b })));
    expect(callsTo(run.calls, 'Summarise-gitlab')[0]!.input).toEqual({
      action: 'summarise', owner, source: 'gitlab', startedAt: '2026-11-19T03:00:04.123Z',
      batches: BATCHES.map(({ index }) => ({ index, complete: true, quarantined: 0, stale: 0 })),
    });
    expect(callsTo(run.calls, 'RemoveLock-gitlab')[0]!.input).toEqual({ action: 'release', owner, source: 'gitlab' });
  });

  it('lock held by another run: Skipped, no release, no email (D27)', () => {
    const run = simulate(DEF, exporter(({ state }) =>
      state === 'AddLock-gitlab' ? { acquired: false, heldBy: 'ingest#run-0' } : undefined));
    expect((run.output as unknown[])[0]).toEqual({ source: 'gitlab', outcome: 'skipped' });
    expect(run.calls.filter((c) => /-gitlab$/.test(c.state)).map((c) => c.state)).toEqual(['AddLock-gitlab']);
    expect((run.output as unknown[])[1]).toMatchObject({ source: 'confluence', outcome: 'ok' });
  });

  it('exporter busy past EXPORTER_BUSY_RETRY at AddLock: Skipped after 7 calls, no release', () => {
    const run = simulate(DEF, exporter(({ state }) => {
      if (state === 'AddLock-gitlab') throw new TaskFailure('Lambda.TooManyRequestsException');
      return undefined;
    }));
    expect(callsTo(run.calls, 'AddLock-gitlab').length).toBe(7);
    expect((run.output as unknown[])[0]).toEqual({ source: 'gitlab', outcome: 'skipped' });
    expect(callsTo(run.calls, 'ReleaseLockOnFailure-gitlab')).toEqual([]);
  });

  it('batch 2 of 3 times out (D-136): the Pass returns an incomplete batch, batch 3 still runs, no release, no email', () => {
    const run = simulate(DEF, exporter(({ state, input }) => {
      if (state === 'ExportBatch-gitlab' && (input as { index: number }).index === 1) throw new TaskFailure('Sandbox.Timedout');
      return undefined;
    }));
    expect(callsTo(run.calls, 'ExportBatch-gitlab').length).toBe(3);
    expect((callsTo(run.calls, 'Summarise-gitlab')[0]!.input as { batches: unknown[] }).batches).toEqual([
      { index: 0, complete: true, quarantined: 0, stale: 0 },
      { index: 1, complete: false, quarantined: 0, stale: 0 },
      { index: 2, complete: true, quarantined: 0, stale: 0 },
    ]);
    expect(run.calls.filter((c) => /^(ReleaseLockOnFailure|NotifyFailure)-/.test(c.state))).toEqual([]);
    expect(callsTo(run.calls, 'RemoveLock-gitlab').length).toBe(1);
  });

  it('batch 2 of 3 fails with LockLost: batch 3 never starts; release, then 1 email with source, error, execution', () => {
    const run = simulate(DEF, exporter(({ state, input }) => {
      if (state === 'ExportBatch-gitlab' && (input as { index: number }).index === 1) throw new TaskFailure('LockLost');
      return undefined;
    }));
    expect(callsTo(run.calls, 'ExportBatch-gitlab').length).toBe(2);
    expect(run.calls.filter((c) => /-gitlab$/.test(c.state)).map((c) => c.state).slice(-2))
      .toEqual(['ReleaseLockOnFailure-gitlab', 'NotifyFailure-gitlab']);
    const email = callsTo(run.calls, 'NotifyFailure-gitlab')[0]!.input as { Message: unknown; Subject: string };
    expect(email.Message).toEqual({
      source: 'gitlab', error: 'LockLost', execution: 'arn:aws:states:eu-west-1:111111111111:execution:Machine:exec-1',
    });
    expect(email.Subject).toBe('RAG sync: export failed (gitlab)');
    expect(run.output).toEqual([{ source: 'gitlab', outcome: 'failed' }, { source: 'confluence', outcome: 'ok', export: EXPORT }]);
  });

  it('a malformed acquire result goes to the failure path with a named error, never States.Runtime', () => {
    const run = simulate(DEF, exporter(({ state }) => (state === 'AddLock-gitlab' ? { acquired: true } : undefined)));
    expect(run.status).toBe('SUCCEEDED');
    expect((callsTo(run.calls, 'NotifyFailure-gitlab')[0]!.input as { Message: { error: string } }).Message.error)
      .toBe('UnexpectedResult');
    expect((run.output as unknown[])[0]).toEqual({ source: 'gitlab', outcome: 'failed' });
  });

  it('summarise says failed: release, email, failed', () => {
    const run = simulate(DEF, exporter(({ state }) => (state === 'Summarise-gitlab' ? { outcome: 'failed' } : undefined)));
    expect(callsTo(run.calls, 'RemoveLock-gitlab')).toEqual([]);
    expect(callsTo(run.calls, 'ReleaseLockOnFailure-gitlab').length).toBe(1);
    expect((run.output as unknown[])[0]).toEqual({ source: 'gitlab', outcome: 'failed' });
  });

  it('the release waits while the exporter is busy (throttled 3 times), then runs', () => {
    const run = simulate(DEF, exporter(({ state, attempt }) => {
      if (state === 'ExportBatch-gitlab') throw new TaskFailure('LockLost');
      if (state === 'ReleaseLockOnFailure-gitlab' && attempt < 3) throw new TaskFailure('Lambda.TooManyRequestsException');
      return undefined;
    }));
    expect(callsTo(run.calls, 'ReleaseLockOnFailure-gitlab').length).toBe(4);
    expect((callsTo(run.calls, 'NotifyFailure-gitlab')[0]!.input as { Message: { error: string } }).Message.error)
      .toBe('LockLost');
  });

  it('ExportBatch: 960 s Task timeout, retries only Lambda.TooManyRequestsException; every exporter Task has the busy retrier', () => {
    const map = DEF.States.Exports!.Branches![0]!.States['ExportBatches-gitlab']!;
    const batch = map.ItemProcessor!.States['ExportBatch-gitlab']!;
    expect(batch.TimeoutSeconds).toBe(960);
    expect(batch.Retry!.map((r) => r.ErrorEquals)).toEqual([['Lambda.TooManyRequestsException']]);
    expect(batch.Catch!.map((c) => c.ErrorEquals)).toEqual([['Sandbox.Timedout', 'Lambda.Unknown', 'States.Timeout']]);
    for (const state of ['AddLock', 'Summarise', 'RemoveLock', 'ReleaseLockOnFailure']) {
      const task = DEF.States.Exports!.Branches![0]!.States[`${state}-gitlab`]!;
      expect(task.TimeoutSeconds, state).toBe(30);
      expect(task.Retry, state).toContainEqual(expect.objectContaining({
        ErrorEquals: ['Lambda.TooManyRequestsException'], JitterStrategy: 'NONE',
      }));
    }
  });
});
