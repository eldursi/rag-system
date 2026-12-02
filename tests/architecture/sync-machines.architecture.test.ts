// Architecture test (resumable-per-scope-export tickets 01-05, ADR-0022): the ExportSource machine and its
// wiring into RagIngestionStack, run in the ASL simulator. 1 execution per source; this is the 1 home for
// its paths. IngestSource's paths: ingest-source-construct.test.ts. The schedules: architecture/sync-cadence.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Table, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { ExportSource } from '../../infra/constructs/export-source-construct.js';
import { SOURCE_EXPORT_DEFAULTS, SYNC_TIMING } from '../../infra/constructs/sync-timing.js';
import { synthIngestion } from '../support/synth.js';
import { definitions, simulate, TaskFailure, type AslDefinition, type AslState, type TaskCall } from '../support/asl-simulator.js';
import { testApp } from '../support/test-app.js';
import syncProtocol from '../../contracts/sync-protocol.contract.json' with { type: 'json' };
import sourceRecord from '../../contracts/source-record.contract.json' with { type: 'json' };

const SOURCES = ['gitlab', 'confluence'] as const;
const FN = (s: string) => `arn:aws:lambda:eu-west-1:111111111111:function:${s}`;
const CL = (s: string) => `arn:aws:lambda:eu-west-1:111111111111:function:cleanup-${s}`;
const SCOPES = { gitlab: ['group/a', 'group/b', 'group/c'], confluence: ['SPACE'] } as const;
const EXECUTION = 'arn:aws:states:eu-west-1:111111111111:execution:Machine:exec-1';
const OWNER = 'export#exec-1';
// The simulator's execution start, in whole seconds (`utc_iso`).
const CAPTURED = '2026-11-19T03:00:04Z';

const stack = new Stack(testApp(), 'SyncMachinesTest', { env: { account: '111111111111', region: 'eu-west-1' } });
new ExportSource(stack, 'ExportSource', {
  topic: new Topic(stack, 'Ops'),
  requestQueue: new Queue(stack, 'Requests'),
  controlTable: new Table(stack, 'Control', { partitionKey: { name: 'pk', type: AttributeType.STRING } }),
  sources: SOURCES.map((source) => ({
    source, exportFn: LambdaFunction.fromFunctionArn(stack, `Fn-${source}`, FN(source)),
    cleanupFn: LambdaFunction.fromFunctionArn(stack, `Cl-${source}`, CL(source)),
    scopes: SCOPES[source], settings: SOURCE_EXPORT_DEFAULTS[source],
  })),
  schedulesEnabled: false,
});
const template = Template.fromStack(stack);
const DEF: AslDefinition = Object.values(definitions(template))[0]!;

const payloadOf = (c: TaskCall) => (c.input as { Payload: Record<string, unknown> }).Payload;
const DONE = { status: 'done', outcome: 'complete', heldBack: 0, stale: 0 };
// A green exporter, cleanup and table; `override` answers 1 call first (throw a TaskFailure to fail it).
function handler(override: (call: TaskCall) => unknown = () => undefined) {
  return (call: TaskCall): unknown => {
    const answer = override(call);
    if (answer !== undefined) return answer;
    if (call.state === 'ExportScope') return { Payload: DONE };
    if (call.state === 'CleanupRemovedScopes') return { Payload: { status: 'done', unrepaired: 0 } };
    return {};
  };
}
const run = (source: string, override?: (call: TaskCall) => unknown, input: Record<string, unknown> = {}) =>
  simulate(DEF, handler(override), { input: { source, ...input } });
const calls = (r: { calls: TaskCall[] }, state: string) => r.calls.filter((c) => c.state === state);
const states = (r: { calls: TaskCall[] }) => r.calls.map((c) => c.state);
const request = (r: { calls: TaskCall[] }) => (calls(r, 'SendIngestionRequest')[0]?.input as { MessageBody: Record<string, unknown> } | undefined)?.MessageBody;
const email = (c: TaskCall) => (c.input as { Message: { source: string; error: string; execution: string } }).Message;
const scopeOf = (c: TaskCall) => payloadOf(c).scope;
const failScope = (scope: string, error: string) => (c: TaskCall) => {
  if (c.state === 'ExportScope' && scopeOf(c) === scope) throw new TaskFailure(error);
  return undefined;
};
const failCleanup = (error: string) => (c: TaskCall) => {
  if (c.state === 'CleanupRemovedScopes') throw new TaskFailure(error);
  return undefined;
};
// Answers `scope`'s worker calls in order from `answers`, then DONE.
const scripted = (scope: string, answers: Record<string, unknown>[]) => {
  let n = 0;
  return (c: TaskCall) => (c.state === 'ExportScope' && scopeOf(c) === scope ? { Payload: answers[n++] ?? DONE } : undefined);
};

describe('ExportSource: 1 execution per source', () => {
  it('has the states of the spec (2.1, 2.2), defined once whatever the number of sources', () => {
    const flat = (def: AslDefinition): string[] => Object.entries(def.States).flatMap(([n, s]) =>
      [n, ...(s.ItemProcessor ? flat(s.ItemProcessor) : [])]);
    expect(flat(DEF).sort()).toEqual([
      'AddLock', 'CheckDeadline', 'CheckScopeCounts', 'CleanupMore?', 'CleanupRemovedScopes', 'Completion', 'CompletionFailed', 'Config-confluence', 'Config-gitlab',
      'DrainBeforeRelease', 'ExportFailed', 'ExportScope', 'ExportScopes', 'IncrementScopeRound', 'Interrupted', 'InvalidScopeResult',
      'MarkDraining', 'NextCleanupRound', 'NotifyFailure', 'PastDeadline?', 'ScopePastDeadline', 'ReleaseAfterError', 'ReleaseInterrupted', 'RequestSent', 'Route', 'ScopeBusy?',
      'ScopeComplete', 'ScopeIncomplete', 'ScopeKilled', 'ScopeResult', 'ScopeRoundLimit', 'SendIngestionRequest', 'Skipped',
      'UnknownSource', 'Usable?', 'ValidScopeCounts', 'WaitForSource', 'WaitOrContinue', 'WaitScopeBusy',
    ].sort());
    expect(DEF.StartAt).toBe('Route');
  });

  it('ok: takes the lock natively, exports every scope, cleans up, sends 1 request with the contract keys', () => {
    const r = run('gitlab');
    expect(r.end).toEqual({ state: 'RequestSent', type: 'Succeed' });
    expect(states(r)).toEqual(['AddLock', 'ExportScope', 'ExportScope', 'ExportScope', 'CleanupRemovedScopes', 'SendIngestionRequest']);
    expect(calls(r, 'AddLock')[0]!.input).toEqual({
      TableName: 'TOKEN',
      Item: {
        pk: { S: 'lock#gitlab' }, lockOwner: { S: OWNER },
        // $now() is the state's entered time in the simulator; the lock lasts SOURCE_LOCK (25 h).
        lockExpiresAt: { S: '2026-11-20T04:40:00Z' }, acquiredAt: { S: '2026-11-19T03:40:00Z' },
      },
      ConditionExpression: sourceRecord.lock.conditions.acquire,
      ExpressionAttributeValues: { ':me': { S: OWNER } },
    });
    expect(calls(r, 'ExportScope').map((c) => c.input))
      .toEqual(SCOPES.gitlab.map((scope) => ({ FunctionName: FN('gitlab'), Payload: { source: 'gitlab', scope, owner: OWNER } })));
    expect(calls(r, 'CleanupRemovedScopes')[0]!.input).toEqual({ FunctionName: CL('gitlab'), Payload: { source: 'gitlab', owner: OWNER } });
    expect(request(r)).toEqual({
      version: 1, source: 'gitlab', owner: OWNER, exportId: 'exec-1', correlationId: EXECUTION,
      exportStartedAt: '2026-11-19T03:00:04.123Z', requestedAt: '2026-11-19T03:40:00.000Z', outcome: 'ok',
      export: { exportComplete: true, snapshotCapturedAt: CAPTURED, heldBack: 0, stale: 0 },
    });
    expect(Object.keys(request(r)!).sort()).toEqual([...syncProtocol.ingestionRequest.keys].sort());
  });

  it('each source calls only its own exporter, cleanup and lock; the other source runs the same definition', () => {
    const r = run('confluence');
    expect(calls(r, 'ExportScope').map((c) => c.input)).toEqual([{ FunctionName: FN('confluence'), Payload: { source: 'confluence', scope: 'SPACE', owner: OWNER } }]);
    expect(calls(r, 'CleanupRemovedScopes')[0]!.input).toMatchObject({ FunctionName: CL('confluence') });
    expect((calls(r, 'AddLock')[0]!.input as { Item: { pk: { S: string } } }).Item.pk.S).toBe('lock#confluence');
    expect(request(r)).toMatchObject({ source: 'confluence', outcome: 'ok' });
  });

  // F1: no state reads another source, so a GitLab failure cannot reach a Confluence execution.
  it('F1: GitLab fails while Confluence sends its request', () => {
    const gitlab = run('gitlab', failScope('group/a', 'LockLost'));
    const confluence = run('confluence');
    expect(gitlab.end.state).toBe('ExportFailed');
    expect(request(gitlab)).toBeUndefined();
    expect(confluence.end.state).toBe('RequestSent');
    expect(JSON.stringify(DEF)).not.toMatch(/"(Parallel)"|\$\.sources/);
  });

  it('F11: an unknown or missing source fails before any lock', () => {
    for (const input of [{ source: 'jira' }, {}]) {
      const r = simulate(DEF, handler(), { input });
      expect(r).toMatchObject({ status: 'FAILED', error: 'UnknownSource' });
      expect(r.calls).toEqual([]);
    }
  });

  it('the exporter, cleanup and scopes come from the definition, never from the input (D2)', () => {
    const r = run('gitlab', undefined, { functionArn: 'arn:evil', cleanupArn: 'arn:evil', scopes: ['evil'] });
    expect(r.calls.every((c) => !JSON.stringify(c.input).includes('evil'))).toBe(true);
  });

  it('F10: a lock held by another run skips the execution: 1 call, no release, no email', () => {
    const r = run('gitlab', (c) => { if (c.state === 'AddLock') throw new TaskFailure('DynamoDB.ConditionalCheckFailedException'); });
    expect(r.end).toEqual({ state: 'Skipped', type: 'Succeed' });
    expect(states(r)).toEqual(['AddLock']);
  });

  it('a throttled acquire is retried (the same owner may take its own lock again) and the export goes on', () => {
    const r = run('gitlab', (c) => {
      if (c.state === 'AddLock' && c.attempt === 0) throw new TaskFailure('DynamoDB.ProvisionedThroughputExceededException');
      return undefined;
    });
    expect(states(r).slice(0, 3)).toEqual(['AddLock', 'AddLock', 'ExportScope']);
    expect(r.end.state).toBe('RequestSent');
  });

  it('an acquire that keeps failing: release (an earlier attempt may have written the lock), no drain, 1 email', () => {
    const r = run('gitlab', (c) => { if (c.state === 'AddLock') throw new TaskFailure('DynamoDB.InternalServerErrorException'); });
    expect(states(r)).toEqual([...Array(5).fill('AddLock'), 'ReleaseAfterError', 'NotifyFailure']);
    expect(r.visited).not.toContain('DrainBeforeRelease');
    expect(email(calls(r, 'NotifyFailure')[0]!)).toEqual({ source: 'gitlab', error: 'DynamoDB.InternalServerErrorException', execution: EXECUTION });
    expect(r.end.state).toBe('ExportFailed');
  });

  it('the release is native, conditional on this owner, for this source only', () => {
    const r = run('gitlab', failCleanup('ValueError'));
    expect(calls(r, 'ReleaseAfterError')[0]!.input).toEqual({
      TableName: 'TOKEN', Key: { pk: { S: 'lock#gitlab' } },
      ConditionExpression: sourceRecord.lock.conditions.release, ExpressionAttributeValues: { ':me': { S: OWNER } },
    });
  });

  it('F8: a failed cleanup: drain, release, 1 email, no request', () => {
    const r = run('gitlab', failCleanup('ValueError'));
    expect(r.visited.slice(-4)).toEqual(['DrainBeforeRelease', 'ReleaseAfterError', 'NotifyFailure', 'ExportFailed']);
    expect(request(r)).toBeUndefined();
  });

  it('spec 9.2: a failed Map Run marks the lock draining (owner condition) before the drain and the release', () => {
    const r = run('gitlab', failScope('group/b', 'LockLost'));
    const i = r.visited.indexOf('MarkDraining');
    expect(r.visited.slice(i, i + 3)).toEqual(['MarkDraining', 'DrainBeforeRelease', 'ReleaseAfterError']);
    expect(calls(r, 'MarkDraining')[0]!.input).toEqual({
      TableName: 'TOKEN', Key: { pk: { S: 'lock#gitlab' } }, UpdateExpression: 'SET draining = :true',
      ConditionExpression: sourceRecord.lock.conditions.release,
      ExpressionAttributeValues: { ':me': { S: OWNER }, ':true': { BOOL: true } },
    });
    const gone = run('gitlab', (c) => {
      if (c.state === 'MarkDraining') throw new TaskFailure('DynamoDB.ConditionalCheckFailedException');
      return failScope('group/b', 'LockLost')(c);
    });
    expect(gone.visited).toContain('DrainBeforeRelease'); // drain anyway
  });

  it('spec 9.7: past the export deadline a child calls no worker and ends incomplete; the parent still sends', () => {
    const r = simulate(DEF, handler(), { input: { source: 'gitlab' }, context: {
      Execution: { Name: 'exec-1', Id: EXECUTION, StartTime: '2026-11-17T00:00:00.000Z' }, State: { EnteredTime: '2026-11-19T03:40:00.000Z' },
    } });
    expect(calls(r, 'ExportScope')).toEqual([]);
    expect(r.visited.filter((n) => n === 'ScopePastDeadline')).toHaveLength(SCOPES.gitlab.length);
    expect(request(r)).toMatchObject({ outcome: 'incomplete', export: { exportComplete: false } });
  });

  it('F7 (machine side): cleanup loops `more` up to its round cap; at the cap the source is incomplete', () => {
    const more = run('gitlab', (c) => (c.state === 'CleanupRemovedScopes' ? { Payload: { status: 'more', unrepaired: 0 } } : undefined));
    expect(calls(more, 'CleanupRemovedScopes')).toHaveLength(SOURCE_EXPORT_DEFAULTS.gitlab.maxCleanupRounds);
    expect(request(more)).toMatchObject({ outcome: 'incomplete', export: { exportComplete: false } });
    let n = 0;
    const twice = run('gitlab', (c) => (c.state === 'CleanupRemovedScopes' ? { Payload: { status: n++ ? 'done' : 'more', unrepaired: 0 } } : undefined));
    expect(calls(twice, 'CleanupRemovedScopes')).toHaveLength(2);
    expect(request(twice)).toMatchObject({ outcome: 'ok' });
  });

  // Spec 9.2: a failed Map stops no Lambda invocation it started. An ambiguous invoke error
  // (Lambda.ServiceException) may leave the call running, so every Map failure drains first.
  for (const error of ['LockLost', 'ValueError', 'Lambda.ServiceException', 'Lambda.SdkClientException']) {
    it(`a scope that fails with ${error}: the Map stops, the path drains ${SYNC_TIMING.drainWait.toSeconds()} s, then releases and emails`, () => {
      const r = run('gitlab', failScope('group/b', error));
      expect(calls(r, 'ExportScope')).toHaveLength(2);
      const i = r.visited.indexOf('DrainBeforeRelease');
      expect(i).toBeGreaterThan(-1);
      expect(r.visited.slice(i, i + 3)).toEqual(['DrainBeforeRelease', 'ReleaseAfterError', 'NotifyFailure']);
      expect(email(calls(r, 'NotifyFailure')[0]!).error).toBe(error);
      expect(request(r)).toBeUndefined();
      expect(r.end.state).toBe('ExportFailed');
    });
  }

  it('the drain waits longer than 1 exporter call', () => {
    expect(DEF.States.DrainBeforeRelease!.Seconds).toBe(SYNC_TIMING.drainWait.toSeconds());
    expect(Number(DEF.States.DrainBeforeRelease!.Seconds)).toBeGreaterThan(SYNC_TIMING.exporterLambdaTimeout.toSeconds());
  });

  for (const error of ['Sandbox.Timedout', 'Lambda.Unknown', 'States.Timeout']) {
    it(`F2: a scope that ends in ${error}: other scopes run; interrupted; release, no request, no email`, () => {
      const r = run('gitlab', failScope('group/b', error));
      expect(calls(r, 'ExportScope')).toHaveLength(3);
      expect(states(r).slice(-1)).toEqual(['ReleaseInterrupted']);
      expect(r.end).toEqual({ state: 'Interrupted', type: 'Succeed' });
    });
  }

  it('an incomplete scope: the request says incomplete', () => {
    const r = run('gitlab', scripted('group/a', [{ ...DONE, outcome: 'incomplete', heldBack: 2, stale: 1 }]));
    expect(request(r)).toMatchObject({ outcome: 'incomplete', export: { exportComplete: false, heldBack: 2, stale: 1 } });
  });

  it('D-74: 1 stale scope keeps the export complete (the commit is partial); every scope stale is a source outage', () => {
    const one = run('gitlab', scripted('group/a', [{ ...DONE, stale: 1 }]));
    expect(request(one)).toMatchObject({ outcome: 'ok', export: { exportComplete: true, stale: 1 } });
    const all = run('gitlab', (c) => (c.state === 'ExportScope' ? { Payload: { ...DONE, stale: 1 } } : undefined));
    expect(request(all)).toBeUndefined();
    expect(all.visited.slice(-4)).toEqual(['CompletionFailed', 'ReleaseAfterError', 'NotifyFailure', 'ExportFailed']);
  });

  // D-74 approved as a narrow exception (owner, 2026-12-02): partial freshness only when every other scope completed.
  describe('D-74 conditions', () => {
    const staleA = scripted('group/a', [{ ...DONE, stale: 1 }]);
    const both = (...fs: ((c: TaskCall) => unknown)[]) => (c: TaskCall) => fs.reduce<unknown>((a, f) => a ?? f(c), undefined);

    it('a stale scope beside a round-capped scope: incomplete; freshness does not move', () => {
      const capped = scripted('group/b', Array(20).fill({ status: 'more', heldBack: 0, stale: 0 }));
      expect(request(run('gitlab', both(staleA, capped)))).toMatchObject({ outcome: 'incomplete', export: { exportComplete: false, stale: 1 } });
    });

    it('a stale scope beside an unread document or a long wait: incomplete', () => {
      const unread = scripted('group/b', [{ ...DONE, outcome: 'incomplete' }]);
      expect(request(run('gitlab', both(staleA, unread)))).toMatchObject({ outcome: 'incomplete' });
      const wait = scripted('group/b', [{ status: 'wait', waitSeconds: 7200, heldBack: 0, stale: 0 }]);
      expect(request(run('gitlab', both(staleA, wait)))).toMatchObject({ outcome: 'incomplete' });
    });

    it('a stale scope with unfinished cleanup: incomplete', () => {
      const cleanupCapped = (c: TaskCall) => (c.state === 'CleanupRemovedScopes' ? { Payload: { status: 'more', unrepaired: 0 } } : undefined);
      expect(request(run('gitlab', both(staleA, cleanupCapped)))).toMatchObject({ outcome: 'incomplete' });
    });

    it('a stale scope beside a killed scope: interrupted, no request', () => {
      const r = run('gitlab', both(staleA, failScope('group/b', 'Sandbox.Timedout')));
      expect(request(r)).toBeUndefined();
      expect(r.end.state).toBe('Interrupted');
    });

    it('an approved scope still claimed after the Map (a possibly torn pair): interrupted, no request, release', () => {
      const r = run('gitlab', (c) => (c.state === 'CleanupRemovedScopes' ? { Payload: { status: 'done', unrepaired: 1 } } : undefined));
      expect(request(r)).toBeUndefined();
      expect(states(r).slice(-1)).toEqual(['ReleaseInterrupted']);
    });

    it('a cleanup result without the unrepaired count: failed', () => {
      const r = run('gitlab', (c) => (c.state === 'CleanupRemovedScopes' ? { Payload: { status: 'done', unrepaired: 'x' } } : undefined));
      expect(r.visited).toContain('CompletionFailed');
      expect(request(r)).toBeUndefined();
    });
  });

  it('F4: a scope loops `more` until done; at the round cap it ends incomplete', () => {
    const more = { status: 'more', heldBack: 0, stale: 0 };
    const loops = run('gitlab', scripted('group/a', [more, more]));
    expect(calls(loops, 'ExportScope').filter((c) => scopeOf(c) === 'group/a')).toHaveLength(3);
    expect(request(loops)).toMatchObject({ outcome: 'ok' });
    const capped = run('gitlab', scripted('group/a', Array(20).fill(more)));
    expect(calls(capped, 'ExportScope').filter((c) => scopeOf(c) === 'group/a')).toHaveLength(SOURCE_EXPORT_DEFAULTS.gitlab.maxRoundsPerScope);
    expect(request(capped)).toMatchObject({ outcome: 'incomplete' });
  });

  it('F5, F6: a wait within maxWaitSeconds waits durably and resumes; a longer one ends the scope incomplete', () => {
    const short = run('gitlab', scripted('group/a', [{ status: 'wait', waitSeconds: 900, heldBack: 0, stale: 0 }]));
    expect(short.visited).toContain('WaitForSource');
    expect(calls(short, 'ExportScope').filter((c) => scopeOf(c) === 'group/a')).toHaveLength(2);
    expect(request(short)).toMatchObject({ outcome: 'ok' });
    const long = run('gitlab', scripted('group/a', [{ status: 'wait', waitSeconds: 7200, heldBack: 0, stale: 0 }]));
    expect(long.visited).not.toContain('WaitForSource');
    expect(request(long)).toMatchObject({ outcome: 'incomplete' });
  });

  it('F3 (machine side): a busy scope waits 60 s and tries again as 1 round', () => {
    const r = run('gitlab', scripted('group/a', [{ status: 'busy' }]));
    expect(r.visited).toContain('WaitScopeBusy');
    expect(request(r)).toMatchObject({ outcome: 'ok' });
  });

  it('completion matches the contract example', () => {
    const { example } = syncProtocol.completion;
    const r = simulate(DEF, handler((c) => (c.state === 'ExportScope' ? { Payload: { status: 'done', ...example.results[0] } } : undefined)), {
      input: { source: 'confluence' }, context: {
        Execution: { Name: 'exec-1', Id: EXECUTION, StartTime: example.startedAt }, State: { EnteredTime: '2026-11-19T03:40:00.000Z' },
      } });
    expect(request(r)).toMatchObject(example.out);
  });

  it('a malformed scope result: the item fails, the path drains, releases and emails', () => {
    for (const bad of [{ status: 'done' }, { ...DONE, heldBack: -1 }, { ...DONE, outcome: 'yes' }, { status: 'odd', heldBack: 0, stale: 0 }]) {
      const r = run('gitlab', (c) => (c.state === 'ExportScope' ? { Payload: bad } : undefined));
      expect(r.visited.slice(-4)).toEqual(['DrainBeforeRelease', 'ReleaseAfterError', 'NotifyFailure', 'ExportFailed']);
      expect(email(calls(r, 'NotifyFailure')[0]!).error).toBe('InvalidScopeResult');
    }
  });

  // Spec 9.6: an unknown send result is retried with the same body; then release (the Map has returned:
  // no drain). A message that did arrive is refused by IngestSource's takeover, because the lock is gone.
  it('a request whose send result stays unknown: 4 identical sends, then release and 1 email', () => {
    const r = run('gitlab', (c) => { if (c.state === 'SendIngestionRequest') throw new TaskFailure('States.Timeout'); });
    const sends = calls(r, 'SendIngestionRequest');
    expect(sends).toHaveLength(4);
    expect(new Set(sends.map((c) => JSON.stringify(c.input))).size).toBe(1);
    expect(r.visited).not.toContain('DrainBeforeRelease');
    expect(states(r).slice(-2)).toEqual(['ReleaseAfterError', 'NotifyFailure']);
    expect(r.end.state).toBe('ExportFailed');
  });

  it('a release that finds the lock gone still emails; a release that fails emails its own error', () => {
    const gone = run('gitlab', (c) => {
      if (c.state === 'CleanupRemovedScopes') throw new TaskFailure('ValueError');
      if (c.state === 'ReleaseAfterError') throw new TaskFailure('DynamoDB.ConditionalCheckFailedException');
      return undefined;
    });
    expect(email(calls(gone, 'NotifyFailure')[0]!).error).toBe('ValueError');
    const broken = run('gitlab', (c) => {
      if (c.state === 'ExportScope') throw new TaskFailure('Sandbox.Timedout');
      if (c.state === 'ReleaseInterrupted') throw new TaskFailure('DynamoDB.InternalServerErrorException');
      return undefined;
    });
    expect(email(calls(broken, 'NotifyFailure')[0]!).error).toBe('DynamoDB.InternalServerErrorException');
    expect(broken.end.state).toBe('ExportFailed');
  });

  describe('structure', () => {
    const flatten = (def: AslDefinition): [string, AslState][] =>
      Object.entries(def.States).flatMap(([n, s]): [string, AslState][] =>
        [[n, s], ...[...(s.Branches ?? []), ...(s.ItemProcessor ? [s.ItemProcessor] : [])].flatMap(flatten)]);
    const all = flatten(DEF);
    const lambdaTasks = all.filter(([, s]) => s.Type === 'Task' && String(s.Resource).includes(':lambda:'));

    it('ExportScope and CleanupRemovedScopes: 960 s; ExportScope retries only a refused call (D-136)', () => {
      expect(lambdaTasks.map(([n]) => n).sort()).toEqual(['CleanupRemovedScopes', 'ExportScope']);
      for (const [name, s] of lambdaTasks) expect(s.TimeoutSeconds, name).toBe(960);
      expect(all.find(([n]) => n === 'ExportScope')![1].Retry!.map((r) => r.ErrorEquals)).toEqual([['Lambda.TooManyRequestsException']]);
    });

    it('ExportScopes is a Distributed Map: 1 Standard child execution per scope, no batching, no nested Map', () => {
      const map = DEF.States.ExportScopes!;
      expect(map.ItemProcessor!.ProcessorConfig).toEqual({ Mode: 'DISTRIBUTED', ExecutionType: 'STANDARD' });
      expect(map.ItemsPath).toBe('$.scopes');
      expect(Object.keys(map)).not.toContain('ItemBatcher');
      expect(Object.keys(map)).not.toContain('ToleratedFailurePercentage'); // any child failure fails the Map Run
      expect(Object.values(map.ItemProcessor!.States).filter((st) => st.Type === 'Map')).toEqual([]);
    });

    it('the ExportScopes Map takes its concurrency from the source configuration', () => {
      expect(DEF.States.ExportScopes!.MaxConcurrencyPath).toBe('$.concurrency');
      expect(DEF.States['Config-gitlab']!.Result).toMatchObject({ concurrency: 1, scopes: SCOPES.gitlab });
    });

    it('every Choice comparison sits behind IsPresent', () => {
      const leaves = (rule: Record<string, unknown>): Record<string, unknown>[] =>
        ((rule.And ?? rule.Or) as Record<string, unknown>[] | undefined)?.flatMap(leaves) ?? [rule];
      for (const [name, s] of all.filter(([, st]) => st.Type === 'Choice' && st.Choices)) {
        for (const rule of s.Choices!) {
          const ls = leaves(rule);
          const guarded = new Set(ls.filter((r) => 'IsPresent' in r).map((r) => r.Variable));
          // Fields the Config Pass always writes need no guard.
          const fixed = new Set(['$.cleanupRound', '$.round', '$.cleanup.status']);
          for (const r of ls.filter((x) => !('IsPresent' in x))) {
            expect(guarded.has(r.Variable) || fixed.has(String(r.Variable)), `${name} ${String(r.Variable)}`).toBe(true);
          }
        }
      }
    });

    it('1 email in the definition, with exactly source, error and execution', () => {
      const sns = all.filter(([, s]) => String(JSON.stringify(s.Resource)).includes(':sns:'));
      expect(sns.map(([n]) => n)).toEqual(['NotifyFailure']);
      const message = (sns[0]![1].Parameters as { Message: Record<string, string> }).Message;
      expect(Object.keys(message).map((k) => k.replace(/\.\$$/, '')).sort()).toEqual(['error', 'execution', 'source']);
    });

    it('times out after 24 h; may invoke only the exporters and cleanups, write only the lock items, send only to the queue', () => {
      expect((DEF as AslDefinition & { TimeoutSeconds: number }).TimeoutSeconds).toBe(86_400);
      // Distributed Map: the machine may start only its own child executions.
      const machineRef = { Ref: Object.keys(template.findResources('AWS::StepFunctions::StateMachine'))[0] };
      expect(startExecutionGrants(template).filter((g) => g.role.startsWith('ExportSourceMachineRole')).map((g) => g.resource)).toEqual([machineRef]);
      const statements = Object.values(template.findResources('AWS::IAM::Policy')).flatMap((p) =>
        p.Properties.PolicyDocument.Statement as { Action: string | string[]; Resource: unknown; Condition?: unknown }[]);
      const invokes = statements.filter((st) => [st.Action].flat().includes('lambda:InvokeFunction'));
      expect(invokes.map((st) => st.Resource)).toEqual([SOURCES.flatMap((s) => [FN(s), CL(s)])]);
      const dynamo = statements.filter((st) => [st.Action].flat().some((a) => a.startsWith('dynamodb:')));
      expect(dynamo).toHaveLength(1);
      expect([dynamo[0]!.Action].flat().sort()).toEqual(['dynamodb:DeleteItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem']);
      expect(dynamo[0]!.Condition).toEqual({
        'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': SOURCES.map((s) => `lock#${s}`) },
        Null: { 'dynamodb:LeadingKeys': 'false' },
      });
      const sends = statements.filter((st) => [st.Action].flat().includes('sqs:SendMessage'));
      expect(sends.map((st) => JSON.stringify(st.Resource)).sort()).toEqual([expect.stringContaining('ExportSourceScheduleDlq'), expect.stringContaining('Requests')]);
      expect(JSON.stringify(statements)).not.toContain('s3:PutObject');
    });
  });
});

// Step Functions has no resource-based policy, so only identity policies can start a machine: the
// test reads every StartExecution grant in the stack.
describe('ExportSource and IngestSource wired into RagIngestionStack', () => {
  const wired = synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' });
  const machineId = (prefix: string) => Object.keys(wired.findResources('AWS::StepFunctions::StateMachine')).find((id) => id.startsWith(prefix))!;

  it('only the queue consumer may start IngestSource; the schedule role and its own Distributed Map may start ExportSource', () => {
    const grants = startExecutionGrants(wired);
    expect(grants).toHaveLength(3);
    expect(grants.filter((g) => g.role.startsWith('ExportSourceMachineRole')).map((g) => g.resource))
      .toEqual([{ Ref: machineId('ExportSource') }]);
    expect(grants.find((g) => JSON.stringify(g.resource) === JSON.stringify({ Ref: machineId('IngestSource') }))?.role)
      .toMatch(/^IngestSourceConsumerServiceRole/);
    expect(grants.filter((g) => JSON.stringify(g.resource) === JSON.stringify({ Ref: machineId('ExportSource') })).map((g) => g.role).sort())
      .toEqual([expect.stringMatching(/^ExportSourceMachineRole/), expect.stringMatching(/^ExportSourceScheduleRole/)]);
    const trust = Object.entries(wired.findResources('AWS::IAM::Role')).find(([id]) => id.startsWith('ExportSourceScheduleRole'))![1];
    expect(JSON.stringify(trust.Properties.AssumeRolePolicyDocument)).toContain('scheduler.amazonaws.com');
    expect(JSON.stringify(trust.Properties.AssumeRolePolicyDocument)).toContain('aws:SourceAccount');
  });

  // A batch is retried only when the exporter refused it; reserved concurrency 1 makes a 2nd call a refusal.
  it('each exporter has reserved concurrency 1, and may read but not write its lock', () => {
    const exporters = Object.entries(wired.findResources('AWS::Lambda::Function'))
      .filter(([, fn]) => String(fn.Properties?.Handler).endsWith('_export.handler.lambda_handler'));
    expect(exporters.map(([, fn]) => fn.Properties.ReservedConcurrentExecutions)).toEqual([1, 1]);
    const roles = exporters.map(([, fn]) => (fn.Properties.Role as { 'Fn::GetAtt': [string] })['Fn::GetAtt'][0]);
    const statements = Object.values(wired.findResources('AWS::IAM::Policy'))
      .filter((p) => roles.includes((p.Properties.Roles as { Ref: string }[])[0]!.Ref))
      .flatMap((p) => p.Properties.PolicyDocument.Statement as { Action: string | string[] }[]);
    const actions = statements.flatMap((st) => [st.Action].flat()).filter((a) => a.startsWith('dynamodb:'));
    expect(actions).toContain('dynamodb:GetItem');
    expect(statements.filter((st) => JSON.stringify(st).includes('lock#')).flatMap((st) => [st.Action].flat())).toEqual(['dynamodb:GetItem', 'dynamodb:GetItem']);
  });

  it('the corpus bucket is unchanged: no event notification; the request travels by SQS only', () => {
    const [bucket] = Object.entries(wired.findResources('AWS::S3::Bucket')).filter(([id]) => id.startsWith('CorpusBucket'));
    expect(bucket![1].Properties.NotificationConfiguration).toBeUndefined();
    expect(wired.findResources('Custom::S3BucketNotifications')).toEqual({});
    wired.resourceCountIs('AWS::Events::Rule', 0);
  });

  it('SyncNoRedrive denies states:RedriveExecution on the executions and Distributed Map child executions of both machines (D25)', () => {
    const [policy] = Object.entries(wired.findResources('AWS::IAM::ManagedPolicy')).filter(([id]) => id.startsWith('SyncNoRedrive'));
    expect(policy, 'the SyncNoRedrive managed policy').toBeDefined();
    const statements = policy![1].Properties.PolicyDocument.Statement as { Effect: string; Action: string; Resource: unknown[] }[];
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ Effect: 'Deny', Action: 'states:RedriveExecution' });
    const resources = JSON.stringify(statements[0]!.Resource);
    for (const prefix of ['ExportSource', 'IngestSource']) expect(resources).toContain(machineId(prefix));
    expect(resources.match(/:execution:/g)).toHaveLength(4);
    expect(resources.match(/\/\*"/g)).toHaveLength(2); // `<machine>/*`: the child executions
  });
});

// Every IAM statement that allows states:StartExecution, with the role its policy is attached to.
function startExecutionGrants(t: Template): { resource: unknown; role: string }[] {
  return Object.values(t.findResources('AWS::IAM::Policy')).flatMap((p) => {
    const role = (p.Properties.Roles as { Ref: string }[])[0]!.Ref;
    return (p.Properties.PolicyDocument.Statement as { Action: string | string[]; Resource: unknown }[])
      .filter((st) => [st.Action].flat().includes('states:StartExecution'))
      .map((st) => ({ resource: st.Resource, role }));
  });
}
