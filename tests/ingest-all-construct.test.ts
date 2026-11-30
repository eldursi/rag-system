// The IngestAll construct (infra/constructs/ingest-all-construct.ts) run in the ASL simulator, in a
// test stack. The 1 home for IngestAll's paths; its wiring into RagIngestionStack is in architecture/sync-machines.
import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { IngestAllConstruct } from '../infra/constructs/ingest-all-construct.js';
import { definitions, simulate, TaskFailure, type AslDefinition, type TaskCall } from './support/asl-simulator.js';
import { testApp } from './support/test-app.js';

const SOURCES = ['gitlab', 'confluence'] as const;
const FN_ARN = (s: string) => `arn:aws:lambda:eu-west-1:111111111111:function:${s}`;
const EXECUTION = 'arn:aws:states:eu-west-1:111111111111:execution:Machine:exec-1';
const OWNER = 'ingest#exec-1';
const EXPORT = { exportComplete: true, snapshotCapturedAt: '2026-11-19T03:00:04.123Z', heldBack: 0, stale: 0 };
const entry = (source: string, extra: object = { outcome: 'ok', export: EXPORT }) => ({ source, ...extra });
const INPUT = { version: 2, sources: SOURCES.map((s) => entry(s)) };

const stack = new Stack(testApp(), 'IngestAllTest', { env: { account: '111111111111', region: 'eu-west-1' } });
new IngestAllConstruct(stack, 'IngestAll', {
  knowledgeBaseId: 'KB12345678',
  opsTopic: new Topic(stack, 'Ops'),
  branches: SOURCES.map((name) => ({
    name, dataSourceId: `DS-${name}`, exportFn: LambdaFunction.fromFunctionArn(stack, `Fn-${name}`, FN_ARN(name)),
  })),
});
const template = Template.fromStack(stack);
const DEF = Object.values(definitions(template))[0]! as AslDefinition & { TimeoutSeconds?: number };

// A green ingestion: `polls` running answers, then COMPLETE. `override` replaces 1 answer (or throws).
function ingester(override: (call: TaskCall) => unknown = () => undefined, polls = 0) {
  const seen: Record<string, number> = {};
  return (call: TaskCall): unknown => {
    const answer = override(call);
    if (answer !== undefined) return answer;
    const kind = call.state.replace(/-(gitlab|confluence)$/, '');
    if (kind === 'AddLock') return { acquired: true };
    if (kind === 'StartIngestionJob') return { IngestionJob: { IngestionJobId: `job-${call.state.split('-')[1]}` } };
    if (kind === 'GetIngestionJob') {
      seen[call.state] = (seen[call.state] ?? 0) + 1;
      return seen[call.state]! <= polls
        ? { IngestionJob: { Status: 'IN_PROGRESS' } }
        : { IngestionJob: { Status: 'COMPLETE', Statistics: { NumberOfDocumentsFailed: 0 } } };
    }
    if (kind === 'CommitSource') return { committed: true, partial: false };
    if (kind.startsWith('ReleaseLock')) return { released: true };
    return {};
  };
}
const callsTo = (calls: TaskCall[], state: string) => calls.filter((c) => c.state === state);
const forSource = (calls: TaskCall[], s: string) => calls.filter((c) => c.state.endsWith(`-${s}`)).map((c) => c.state);
const results = (run: { output?: unknown }) => (run.output as { results: unknown[] }).results;
const errorOf = (calls: TaskCall[], state: string) => (callsTo(calls, state)[0]!.input as { Message: { error: string } }).Message.error;

describe('IngestAllConstruct', () => {
  it('commit path: ingest hold, job, 200 polls, commit with the ingest owner, metric; both sources ingested', () => {
    const run = simulate(DEF, ingester(undefined, 200), { input: INPUT });
    expect(run.status).toBe('SUCCEEDED');
    expect(results(run)).toEqual(SOURCES.map((source) => ({ source, outcome: 'ingested' })));
    expect(run.calls.filter((c) => /^(Notify|ReleaseLock)/.test(c.state))).toEqual([]);

    expect(callsTo(run.calls, 'AddLock-gitlab')[0]!.input).toEqual({ action: 'acquire', owner: OWNER, source: 'gitlab', plan: false });
    expect(callsTo(run.calls, 'StartIngestionJob-gitlab')[0]!.input).toEqual({
      KnowledgeBaseId: 'KB12345678', DataSourceId: 'DS-gitlab',
      ClientToken: createHash('sha256').update(`${OWNER}-gitlab`).digest('hex'),
    });
    expect(callsTo(run.calls, 'GetIngestionJob-gitlab').length).toBe(201);
    expect(callsTo(run.calls, 'CommitSource-gitlab')[0]!.input)
      .toEqual({ action: 'commit', owner: OWNER, source: 'gitlab', export: EXPORT, jobId: 'job-gitlab' });
    expect(forSource(run.calls, 'gitlab').slice(-2)).toEqual(['CommitSource-gitlab', 'PublishLastCompleteSync-gitlab']);
  });

  it('accepts the field Step Functions adds when ExportAll starts it with associateWithParent', () => {
    const input = { ...INPUT, AWS_STEP_FUNCTIONS_STARTED_BY_EXECUTION_ID: 'arn:aws:states:eu-west-1:111111111111:execution:ExportAll:exec-1' };
    const run = simulate(DEF, ingester(), { input });
    expect(run.status).toBe('SUCCEEDED');
    expect(results(run)).toEqual(SOURCES.map((source) => ({ source, outcome: 'ingested' })));
  });

  it('incomplete export: the job runs, the hold is removed, no commit', () => {
    const input = { version: 2, sources: [entry('gitlab', { outcome: 'incomplete', export: { ...EXPORT, exportComplete: false } }), entry('confluence')] };
    const run = simulate(DEF, ingester(), { input });
    expect(results(run)[0]).toEqual({ source: 'gitlab', outcome: 'incomplete' });
    expect(callsTo(run.calls, 'ReleaseLock-gitlab')[0]!.input).toEqual({ action: 'release', owner: OWNER, source: 'gitlab' });
    expect(callsTo(run.calls, 'CommitSource-gitlab')).toEqual([]);
    expect(callsTo(run.calls, 'PublishLastCompleteSync-gitlab')).toEqual([]);
  });

  it('a source that failed or was skipped in ExportAll is not ingested and takes no hold', () => {
    const input = { version: 2, sources: [entry('gitlab', { outcome: 'failed' }), entry('confluence', { outcome: 'skipped' })] };
    const run = simulate(DEF, ingester(), { input });
    expect(run.status).toBe('SUCCEEDED');
    expect(results(run)).toEqual(SOURCES.map((source) => ({ source, outcome: 'notIngested' })));
    expect(run.calls).toEqual([]);
  });

  it('lock held: Skipped, no job, no email; the next source still runs', () => {
    const run = simulate(DEF, ingester(({ state }) => (state === 'AddLock-gitlab' ? { acquired: false, heldBy: 'export#run-0' } : undefined)), { input: INPUT });
    expect(forSource(run.calls, 'gitlab')).toEqual(['AddLock-gitlab']);
    expect(results(run)).toEqual([{ source: 'gitlab', outcome: 'skipped' }, { source: 'confluence', outcome: 'ingested' }]);
    expect(run.calls.filter((c) => c.state.startsWith('Notify'))).toEqual([]);
  });

  it('exporter busy past EXPORTER_BUSY_RETRY at AddLock: Skipped after 7 calls', () => {
    const run = simulate(DEF, ingester(({ state }) => {
      if (state === 'AddLock-gitlab') throw new TaskFailure('Lambda.TooManyRequestsException');
      return undefined;
    }), { input: INPUT });
    expect(callsTo(run.calls, 'AddLock-gitlab').length).toBe(7);
    expect(forSource(run.calls, 'gitlab')).not.toContain('StartIngestionJob-gitlab');
    expect(results(run)[0]).toEqual({ source: 'gitlab', outcome: 'skipped' });
  });

  it('KB busy past KB_BUSY_RETRY: hold removed, Skipped, no email', () => {
    const run = simulate(DEF, ingester(({ state }) => {
      if (state === 'StartIngestionJob-gitlab') throw new TaskFailure('BedrockAgent.ConflictException');
      return undefined;
    }), { input: INPUT });
    expect(callsTo(run.calls, 'StartIngestionJob-gitlab').length).toBe(7);
    expect(forSource(run.calls, 'gitlab').slice(-1)).toEqual(['ReleaseLockKbBusy-gitlab']);
    expect(run.calls.filter((c) => c.state.startsWith('Notify'))).toEqual([]);
    expect(results(run)[0]).toEqual({ source: 'gitlab', outcome: 'skipped' });
  });

  it('a failed job: 1 email, then the release, then the next source runs; the execution fails at the end', () => {
    const run = simulate(DEF, ingester(({ state }) => (state === 'GetIngestionJob-gitlab'
      ? { IngestionJob: { Status: 'FAILED' } } : undefined)), { input: INPUT });
    expect(forSource(run.calls, 'gitlab').slice(-2)).toEqual(['NotifyFailure-gitlab', 'ReleaseLockOnFailure-gitlab']);
    expect(callsTo(run.calls, 'NotifyFailure-gitlab')[0]!.input).toMatchObject({
      Subject: 'RAG sync: ingest failed (gitlab)',
      Message: { source: 'gitlab', error: 'IngestionJobFailed', execution: EXECUTION },
    });
    expect(callsTo(run.calls, 'CommitSource-confluence').length).toBe(1);
    expect(run).toMatchObject({ status: 'FAILED', end: { state: 'IngestAllFailed', type: 'Fail' } });
  });

  it('a COMPLETE job with failed documents is a failure, not a commit', () => {
    const run = simulate(DEF, ingester(({ state }) => (state === 'GetIngestionJob-gitlab'
      ? { IngestionJob: { Status: 'COMPLETE', Statistics: { NumberOfDocumentsFailed: 2 } } } : undefined)), { input: INPUT });
    expect(callsTo(run.calls, 'CommitSource-gitlab')).toEqual([]);
    expect(callsTo(run.calls, 'NotifyFailure-gitlab').length).toBe(1);
  });

  it('a failed commit: email with the error name, release, no metric', () => {
    const run = simulate(DEF, ingester(({ state }) => {
      if (state === 'CommitSource-gitlab') throw new TaskFailure('LockLost');
      return undefined;
    }), { input: INPUT });
    expect(callsTo(run.calls, 'PublishLastCompleteSync-gitlab')).toEqual([]);
    expect(errorOf(run.calls, 'NotifyFailure-gitlab')).toBe('LockLost');
    expect(forSource(run.calls, 'gitlab').slice(-2)).toEqual(['NotifyFailure-gitlab', 'ReleaseLockOnFailure-gitlab']);
  });

  // D-134: these 2 errors do not prove the Bedrock job stopped, so the lock stays until its TTL.
  const HOLD_SUBJECT = 'RAG sync: ingest outcome unknown (gitlab) - lock held until it expires';
  // D-136: GetIngestionJob first retries 4 times (5 calls); StartIngestionJob has no retrier for this error.
  const holdCases: [string, string, string, number][] = [
    ['a GetIngestionJob timeout', 'GetIngestionJob-gitlab', 'States.Timeout', 5],
    ['a StartIngestionJob server error', 'StartIngestionJob-gitlab', 'BedrockAgent.InternalServerException', 1],
  ];
  for (const [label, failing, error, calls] of holdCases) {
    it(`${label}: 1 email, no release, the lock is held; the next source still runs (D-134)`, () => {
      const run = simulate(DEF, ingester(({ state }) => {
        if (state === failing) throw new TaskFailure(error);
        return undefined;
      }), { input: INPUT });
      expect(callsTo(run.calls, failing).length).toBe(calls);
      expect(callsTo(run.calls, 'NotifyHold-gitlab').length).toBe(1);
      expect(callsTo(run.calls, 'NotifyHold-gitlab')[0]!.input).toMatchObject({
        Subject: HOLD_SUBJECT, Message: { source: 'gitlab', error, execution: EXECUTION },
      });
      expect(run.calls.filter((c) => /^ReleaseLock/.test(c.state) && c.state.endsWith('-gitlab'))).toEqual([]);
      expect(callsTo(run.calls, 'NotifyFailure-gitlab')).toEqual([]);
      expect(run.visited).toContain('Failed-gitlab');
      expect(callsTo(run.calls, 'CommitSource-confluence').length).toBe(1);
      expect(run).toMatchObject({ status: 'FAILED', end: { state: 'IngestAllFailed', type: 'Fail' } });
    });
  }

  // D-136 (ING-2): GetIngestionJob only reads, so a retry is safe. 4 failed attempts, then an answer: no email.
  for (const error of ['States.Timeout', 'BedrockAgent.InternalServerException', 'BedrockAgent.ServiceUnavailableException']) {
    it(`a poll that fails 4 times with ${error} is retried, then the job commits with no email (D-136)`, () => {
      const run = simulate(DEF, ingester(({ state, attempt }) => {
        if (state === 'GetIngestionJob-gitlab' && attempt < 4) throw new TaskFailure(error);
        return undefined;
      }), { input: INPUT });
      expect(callsTo(run.calls, 'GetIngestionJob-gitlab').length).toBe(5);
      expect(run.calls.filter((c) => c.state.startsWith('Notify'))).toEqual([]);
      expect(callsTo(run.calls, 'CommitSource-gitlab').length).toBe(1);
    });
  }

  it('GetIngestionJob: 30 s Task timeout and 4 jittered retries on transient errors only (D-136)', () => {
    const get = DEF.States['GetIngestionJob-gitlab']!;
    expect(get.TimeoutSeconds).toBe(30);
    expect(get.Retry).toEqual([{
      ErrorEquals: ['States.Timeout', 'BedrockAgent.InternalServerException', 'BedrockAgent.ServiceUnavailableException'],
      IntervalSeconds: 5, MaxAttempts: 4, BackoffRate: 2, MaxDelaySeconds: 60, JitterStrategy: 'FULL',
    }]);
  });

  it('a throttled poll loops back to the wait, with no email', () => {
    let thrown = false;
    const run = simulate(DEF, ingester(({ state }) => {
      if (state === 'GetIngestionJob-gitlab' && !thrown) { thrown = true; throw new TaskFailure('BedrockAgent.ThrottlingException'); }
      return undefined;
    }), { input: INPUT });
    expect(callsTo(run.calls, 'GetIngestionJob-gitlab').length).toBe(2);
    expect(run.visited.filter((s) => s === 'WaitIngestion-gitlab').length).toBe(2);
    expect(run.calls.filter((c) => c.state.startsWith('Notify'))).toEqual([]);
  });

  it('a malformed acquire result goes to the failure path with a named error, never States.Runtime', () => {
    const run = simulate(DEF, ingester(({ state }) => (state === 'AddLock-gitlab' ? {} : undefined)), { input: INPUT });
    expect(errorOf(run.calls, 'NotifyFailure-gitlab')).toBe('UnexpectedResult');
    expect(run.status).toBe('FAILED');
    expect(run.error).not.toBe('States.Runtime');
  });

  describe('InputValid? refuses a bad input before any lock', () => {
    const bad: Record<string, unknown> = {
      'an ARN in an entry': { version: 2, sources: [{ ...entry('gitlab'), exporterArn: FN_ARN('x') }, entry('confluence')] },
      'a dataSourceId in an entry': { version: 2, sources: [{ ...entry('gitlab'), dataSourceId: 'DS' }, entry('confluence')] },
      'a wrong order': { version: 2, sources: [entry('confluence'), entry('gitlab')] },
      'a missing export': { version: 2, sources: [entry('gitlab', { outcome: 'ok' }), entry('confluence')] },
      'an extra entry': { version: 2, sources: [...INPUT.sources, entry('other')] },
      'a missing entry': { version: 2, sources: [entry('gitlab')] },
      'a wrong version': { ...INPUT, version: 1 },
      'a missing outcome': { version: 2, sources: [{ source: 'gitlab' }, entry('confluence')] },
    };
    for (const [name, input] of Object.entries(bad)) {
      it(name, () => {
        const run = simulate(DEF, ingester(), { input });
        expect(run).toMatchObject({ status: 'FAILED', end: { state: 'InputRejected', type: 'Fail' } });
        expect(run.calls.map((c) => c.state)).toEqual(['NotifyInputRejected']);
      });
    }
  });

  it('is a Standard machine with a 24 h timeout and a 60 s poll', () => {
    expect(DEF.TimeoutSeconds).toBe(86_400);
    expect(DEF.States['WaitIngestion-gitlab']!.Seconds).toBe(60);
    template.hasResourceProperties('AWS::StepFunctions::StateMachine', { StateMachineType: 'STANDARD' });
  });

  it('every Choice comparison sits behind an IsPresent on the same path', () => {
    const bare: string[] = [];
    type Rule = { Variable?: string; And?: Rule[]; Or?: Rule[]; IsPresent?: boolean };
    const walk = (rule: Rule, guarded: Set<string>, state: string): void => {
      const rules = rule.And ?? rule.Or;
      if (rules) {
        const inner = new Set(guarded);
        if (rule.And) for (const r of rules) if ('IsPresent' in r) inner.add(r.Variable as string);
        for (const r of rules) walk(r, inner, state);
      } else if (!('IsPresent' in rule) && !guarded.has(rule.Variable as string)) bare.push(`${state}: ${rule.Variable}`);
    };
    for (const [name, s] of Object.entries(DEF.States)) {
      if (s.Type === 'Choice') for (const r of s.Choices! as Rule[]) walk(r, new Set(), name);
    }
    expect(bare).toEqual([]);
  });

  it('every exporter Task has the busy retrier without jitter; every email holds source, error, execution', () => {
    for (const s of SOURCES) {
      for (const state of ['AddLock', 'CommitSource', 'ReleaseLock', 'ReleaseLockOnFailure']) {
        expect(DEF.States[`${state}-${s}`]!.Retry, state).toContainEqual(expect.objectContaining({
          ErrorEquals: ['Lambda.TooManyRequestsException'], JitterStrategy: 'NONE',
        }));
      }
    }
    const emails = Object.entries(DEF.States).filter(([name]) => name.startsWith('Notify'));
    expect(emails.length).toBe(2 * SOURCES.length + 1); // NotifyFailure and NotifyHold per source, NotifyInputRejected
    for (const [name, s] of emails) {
      expect(Object.keys((s.Parameters as { Message: object }).Message).sort(), name).toEqual(['error.$', 'execution.$', 'source']);
    }
  });

  it('IAM: invoke on the 2 exporters only; Bedrock job actions on the KB ARN only; metrics on * only', () => {
    const statements = Object.values(template.findResources('AWS::IAM::Policy'))
      .flatMap((r) => (r.Properties as { PolicyDocument: { Statement: { Action: string | string[]; Resource: unknown }[] } }).PolicyDocument.Statement);
    const by = (action: string) => statements.filter((st) => [st.Action].flat().includes(action));
    expect(by('lambda:InvokeFunction').flatMap((st) => [st.Resource].flat()).sort())
      .toEqual(SOURCES.map(FN_ARN).flatMap((a) => [a, `${a}:*`]).sort());
    for (const action of ['bedrock:StartIngestionJob', 'bedrock:GetIngestionJob']) {
      const resources = by(action).flatMap((st) => [st.Resource].flat());
      expect(resources.length, action).toBe(1);
      expect(JSON.stringify(resources), action).toContain('knowledge-base/KB12345678');
    }
    expect(by('cloudwatch:PutMetricData').map((st) => st.Resource)).toEqual(['*']);
  });
});
