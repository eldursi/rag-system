// Architecture test (D-133, ADR-0022): the ExportAll machine and its wiring into RagIngestionStack, run in the ASL
// simulator. This is the 1 home for ExportAll's paths, including its Map item (sync-steps.ts `exportSource`).
// IngestSource's paths: ingest-source-construct.test.ts. The schedule: architecture/sync-cadence.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { ExportAll } from '../../infra/constructs/export-all-construct.js';
import { synthIngestion } from '../support/synth.js';
import { definitions, simulate, TaskFailure, type AslDefinition, type AslState, type TaskCall } from '../support/asl-simulator.js';
import { testApp } from '../support/test-app.js';
import syncProtocol from '../../contracts/sync-protocol.contract.json' with { type: 'json' };

const SOURCES = ['gitlab', 'confluence'] as const;
const FN = (s: string) => `arn:aws:lambda:eu-west-1:111111111111:function:${s}`;
const EXPORT = { exportComplete: true, snapshotCapturedAt: '2026-11-19T03:00:04.123Z', heldBack: 0, stale: 0 };
const EXECUTION = 'arn:aws:states:eu-west-1:111111111111:execution:Machine:exec-1';
const OWNER = 'export#exec-1';

const stack = new Stack(testApp(), 'SyncMachinesTest', { env: { account: '111111111111', region: 'eu-west-1' } });
new ExportAll(stack, 'ExportAll', {
  topic: new Topic(stack, 'Ops'),
  requestQueue: new Queue(stack, 'Requests'),
  branches: SOURCES.map((source) => ({ source, exportFn: LambdaFunction.fromFunctionArn(stack, `Fn-${source}`, FN(source)) })),
});
const template = Template.fromStack(stack);
const DEF: AslDefinition = Object.values(definitions(template))[0]!;

type Call = TaskCall & { source: string };
/** The source a Task call is for: the exporter ARN, the request body or the email. */
function sourceOf(call: TaskCall): string {
  const i = call.input as { FunctionName?: string; MessageBody?: { source: string }; Message?: { source: string } };
  return i.FunctionName?.split(':function:')[1] ?? i.MessageBody?.source ?? i.Message?.source ?? '';
}
const plan = (n: number) => Array.from({ length: n }, (_, index) => ({ index, scopes: [`scope-${index}`] }));
// A green exporter; `override` answers 1 call first (throw a TaskFailure to fail it).
function exporter(override: (call: Call) => unknown = () => undefined, batches: Record<string, number> = {}) {
  return (raw: TaskCall): unknown => {
    const call = { ...raw, source: sourceOf(raw) };
    const answer = override(call);
    if (answer !== undefined) return answer;
    const payload = (call.input as { Payload?: Record<string, unknown> }).Payload ?? {};
    if (call.state === 'AddLock') return { Payload: { acquired: true, batches: plan(batches[call.source] ?? 2) } };
    if (call.state === 'ExportBatch') return { Payload: { index: payload.index, complete: true, heldBack: 0, stale: 0, killed: false } };
    if (call.state === 'Summarise') {
      // As ingestion/common/protocol.py `summarise`: a killed batch is interrupted; any incomplete batch is incomplete.
      const list = payload.batches as { complete: boolean; killed: boolean }[];
      if (list.some((b) => b.killed)) return { Payload: { outcome: 'interrupted' } };
      const all = list.every((b) => b.complete);
      return { Payload: { outcome: all ? 'ok' : 'incomplete', export: { ...EXPORT, exportComplete: all } } };
    }
    return { Payload: {} };
  };
}
const calls = (run: { calls: TaskCall[] }, state: string, source?: string) =>
  run.calls.filter((c) => c.state === state && (source === undefined || sourceOf(c) === source));
const statesOf = (run: { calls: TaskCall[] }, source: string) => run.calls.filter((c) => sourceOf(c) === source).map((c) => c.state);
const requests = (run: { calls: TaskCall[] }) => Object.fromEntries(calls(run, 'SendIngestionRequest')
  .map((c) => [sourceOf(c), (c.input as { MessageBody: Record<string, unknown> }).MessageBody]));
const email = (c: TaskCall) => (c.input as { Message: { source: string; error: string; execution: string } }).Message;

describe('ExportAll: 19 states, 1 Map item for every source', () => {
  it('has the states of ADR-0022, defined once whatever the number of sources', () => {
    const flat = (def: AslDefinition): string[] => Object.entries(def.States).flatMap(([n, s]) =>
      [n, ...(s.ItemProcessor ? flat(s.ItemProcessor) : [])]);
    expect(flat(DEF).sort()).toEqual([
      'AddLock', 'AnyFailed', 'AnyFailed?', 'Done', 'ExportAllFailed', 'ExportAllSucceeded', 'ExportBatch', 'ExportBatches',
      'Exports', 'Failed', 'NotifyExportsAborted', 'NotifyFailure', 'ReleaseOnError', 'SendIngestionRequest', 'Skipped',
      'Sources', 'Summarise', 'BatchTimedOut', 'Usable?',
    ].sort());
    expect(DEF.States.Exports!.MaxConcurrency ?? 0).toBe(0); // 0 or absent: every source at once
  });

  it('both ok: each source sends 1 request with the contract keys and keeps its lock; no email', () => {
    const run = simulate(DEF, exporter());
    expect(run.end).toEqual({ state: 'ExportAllSucceeded', type: 'Succeed' });
    const sent = requests(run);
    expect(Object.keys(sent).sort()).toEqual(['confluence', 'gitlab']);
    expect(sent.gitlab).toEqual({
      version: 1, source: 'gitlab', owner: OWNER, exportId: 'exec-1', correlationId: EXECUTION,
      exportStartedAt: EXPORT.snapshotCapturedAt, requestedAt: '2026-11-19T03:40:00.000Z', outcome: 'ok', export: EXPORT,
    });
    expect(Object.keys(sent.gitlab!).sort()).toEqual([...syncProtocol.ingestionRequest.keys].sort());
    expect(run.calls.filter((c) => /^(Notify|Release)/.test(c.state))).toEqual([]);
  });

  it('each exporter call goes to that source\'s own exporter, with the export owner', () => {
    const run = simulate(DEF, exporter());
    expect(calls(run, 'AddLock', 'gitlab')[0]!.input).toEqual({ FunctionName: FN('gitlab'), Payload: { action: 'acquire', owner: OWNER, source: 'gitlab', plan: true } });
    expect(calls(run, 'ExportBatch', 'gitlab').map((c) => c.input))
      .toEqual(plan(2).map((b) => ({ FunctionName: FN('gitlab'), Payload: { action: 'exportBatch', owner: OWNER, source: 'gitlab', ...b } })));
    expect(calls(run, 'Summarise', 'gitlab')[0]!.input).toEqual({ FunctionName: FN('gitlab'), Payload: {
      action: 'summarise', owner: OWNER, source: 'gitlab', startedAt: EXPORT.snapshotCapturedAt,
      batches: [0, 1].map((index) => ({ index, complete: true, heldBack: 0, stale: 0, killed: false })),
    } });
  });

  it('the sources and their exporters come from the definition, never from the input (D2)', () => {
    expect(DEF.States.Sources!.Result).toEqual(SOURCES.map((s) => ({ name: s, functionArn: FN(s) })));
    const run = simulate(DEF, exporter(), { input: { sources: [{ name: 'gitlab', functionArn: 'arn:evil' }] } });
    expect(run.calls.every((c) => !JSON.stringify(c.input).includes('arn:evil'))).toBe(true);
  });

  for (const error of ['Sandbox.Timedout', 'Lambda.Unknown', 'States.Timeout']) {
    it(`a batch that ends in ${error}: later batches run, the source is interrupted (summarise releases), no request, no email`, () => {
      const run = simulate(DEF, exporter((c) => {
        if (c.state === 'ExportBatch' && c.source === 'gitlab' && (c.input as { Payload: { index: number } }).Payload.index === 2) throw new TaskFailure(error);
        return undefined;
      }, { gitlab: 48 }));
      expect(calls(run, 'ExportBatch', 'gitlab')).toHaveLength(48);
      const batches = (calls(run, 'Summarise', 'gitlab')[0]!.input as { Payload: { batches: unknown[] } }).Payload.batches;
      expect(batches[2]).toEqual({ index: 2, complete: false, heldBack: 0, stale: 0, killed: true });
      expect(Object.keys(requests(run))).toEqual(['confluence']);
      expect(run.calls.filter((c) => /^(Notify|Release)/.test(c.state))).toEqual([]);
      expect(run.end.state).toBe('ExportAllSucceeded');
    });
  }

  it('an incomplete export (no killed batch) still sends its request', () => {
    const run = simulate(DEF, exporter((c) => (c.state === 'ExportBatch' && c.source === 'gitlab'
      ? { Payload: { index: 0, complete: false, heldBack: 0, stale: 0, killed: false } } : undefined)));
    expect(requests(run).gitlab).toMatchObject({ outcome: 'incomplete', export: { exportComplete: false } });
  });

  it('a failed source releases once and sends 1 email; the other source still sends its request; the run fails', () => {
    const run = simulate(DEF, exporter((c) => {
      if (c.state === 'ExportBatch' && c.source === 'gitlab' && (c.input as { Payload: { index: number } }).Payload.index === 2) throw new TaskFailure('LockLost');
      return undefined;
    }, { gitlab: 48 }));
    expect(calls(run, 'ExportBatch', 'gitlab')).toHaveLength(3);
    expect(statesOf(run, 'gitlab').slice(-2)).toEqual(['ReleaseOnError', 'NotifyFailure']);
    expect(email(calls(run, 'NotifyFailure', 'gitlab')[0]!)).toEqual({ source: 'gitlab', error: 'LockLost', execution: EXECUTION });
    expect(Object.keys(requests(run))).toEqual(['confluence']);
    expect(run.end.state).toBe('ExportAllFailed');
  });

  it('both sources fail: no request, 2 emails, the run fails', () => {
    const run = simulate(DEF, exporter((c) => { if (c.state === 'Summarise') throw new TaskFailure('ValueError'); }));
    expect(requests(run)).toEqual({});
    expect(calls(run, 'NotifyFailure')).toHaveLength(2);
    expect(run.end.state).toBe('ExportAllFailed');
  });

  it('summarise says failed (no batch): it released the lock itself; no request, no email', () => {
    const run = simulate(DEF, exporter((c) => (c.state === 'Summarise' && c.source === 'gitlab' ? { Payload: { outcome: 'failed' } } : undefined)));
    expect(requests(run).gitlab).toBeUndefined();
    expect(calls(run, 'ReleaseOnError')).toEqual([]);
    expect(run.end.state).toBe('ExportAllFailed'); // the item outcome is failed
  });

  it('a held lock (SourceBusy) or a busy exporter skips the source: no email; every source skipped succeeds', () => {
    for (const error of ['SourceBusy', 'Lambda.TooManyRequestsException']) {
      const run = simulate(DEF, exporter((c) => { if (c.state === 'AddLock' && c.source === 'gitlab') throw new TaskFailure(error); }));
      expect(statesOf(run, 'gitlab')).toEqual(error === 'SourceBusy' ? ['AddLock'] : Array(7).fill('AddLock'));
      expect(Object.keys(requests(run))).toEqual(['confluence']);
      expect(calls(run, 'NotifyFailure')).toEqual([]);
    }
    const all = simulate(DEF, exporter((c) => { if (c.state === 'AddLock') throw new TaskFailure('SourceBusy'); }));
    expect(all.end.state).toBe('ExportAllSucceeded');
  });

  it('a request that cannot be sent after 3 retries: release, 1 email; the other source is not affected', () => {
    const run = simulate(DEF, exporter((c) => { if (c.state === 'SendIngestionRequest' && c.source === 'gitlab') throw new TaskFailure('SQS.SqsException'); }));
    expect(calls(run, 'SendIngestionRequest', 'gitlab')).toHaveLength(4);
    expect(statesOf(run, 'gitlab').slice(-2)).toEqual(['ReleaseOnError', 'NotifyFailure']);
    expect(email(calls(run, 'NotifyFailure', 'gitlab')[0]!).error).toBe('SQS.SqsException');
    expect(calls(run, 'SendIngestionRequest', 'confluence')).toHaveLength(1);
  });

  // ADR-0022: an abort releases no lock, because an item may already have handed its lock to IngestSource.
  it('the Exports catch: 1 email, no release, then ExportAllFailed', () => {
    expect(DEF.States.Exports!.Catch).toEqual([expect.objectContaining({ ErrorEquals: ['States.ALL'], Next: 'NotifyExportsAborted' })]);
    const run = simulate({ ...DEF, StartAt: 'NotifyExportsAborted' }, exporter(), { input: { error: { Error: 'States.DataLimitExceeded' } } });
    expect(run.calls.map((c) => c.state)).toEqual(['NotifyExportsAborted']);
    expect(email(run.calls[0]!)).toEqual({ source: 'all', error: 'States.DataLimitExceeded', execution: EXECUTION });
    expect(run.end.state).toBe('ExportAllFailed');
  });

  describe('structure', () => {
    const flatten = (def: AslDefinition): [string, AslState][] =>
      Object.entries(def.States).flatMap(([n, s]): [string, AslState][] =>
        [[n, s], ...[...(s.Branches ?? []), ...(s.ItemProcessor ? [s.ItemProcessor] : [])].flatMap(flatten)]);
    const all = flatten(DEF);
    const lambdaTasks = all.filter(([, s]) => s.Type === 'Task' && String(s.Resource).includes(':lambda:'));

    it('ExportBatch: 960 s and retries only a refused call (D-136); every other exporter Task 30 s with EXPORTER_BUSY_RETRY', () => {
      for (const [name, s] of lambdaTasks) {
        expect(s.TimeoutSeconds, name).toBe(name === 'ExportBatch' ? 960 : 30);
        expect(s.Retry, name).toContainEqual(expect.objectContaining({ ErrorEquals: ['Lambda.TooManyRequestsException'], JitterStrategy: 'NONE' }));
      }
      expect(all.find(([n]) => n === 'ExportBatch')![1].Retry!.map((r) => r.ErrorEquals)).toEqual([['Lambda.TooManyRequestsException']]);
      expect(lambdaTasks.map(([n]) => n).sort()).toEqual(['AddLock', 'ExportBatch', 'ReleaseOnError', 'Summarise']);
    });

    it('every Choice comparison sits behind IsPresent', () => {
      const leaves = (rule: Record<string, unknown>): Record<string, unknown>[] =>
        ((rule.And ?? rule.Or) as Record<string, unknown>[] | undefined)?.flatMap(leaves) ?? [rule];
      for (const [name, s] of all.filter(([, st]) => st.Type === 'Choice')) {
        for (const rule of s.Choices!) {
          const ls = leaves(rule);
          const guarded = new Set(ls.filter((r) => 'IsPresent' in r).map((r) => r.Variable));
          for (const r of ls.filter((x) => !('IsPresent' in x))) expect(guarded.has(r.Variable), `${name} ${String(r.Variable)}`).toBe(true);
        }
      }
    });

    it('2 emails in the definition, each with exactly source, error and execution', () => {
      const sns = all.filter(([, s]) => String(JSON.stringify(s.Resource)).includes(':sns:'));
      expect(sns.map(([n]) => n).sort()).toEqual(['NotifyExportsAborted', 'NotifyFailure']);
      for (const [name, s] of sns) {
        const message = (s.Parameters as { Message: Record<string, string> }).Message;
        expect(Object.keys(message).map((k) => k.replace(/\.\$$/, '')).sort(), name).toEqual(['error', 'execution', 'source']);
      }
    });

    it('the machine times out after 24 h, starts no other machine, may invoke only the exporters and send only to the queue', () => {
      expect((DEF as AslDefinition & { TimeoutSeconds: number }).TimeoutSeconds).toBe(86_400);
      expect(startExecutionGrants(template).filter((g) => g.role.startsWith('ExportAllMachineRole'))).toEqual([]);
      const statements = Object.values(template.findResources('AWS::IAM::Policy')).flatMap((p) =>
        p.Properties.PolicyDocument.Statement as { Action: string | string[]; Resource: unknown }[]);
      const invokes = statements.filter((st) => [st.Action].flat().includes('lambda:InvokeFunction'));
      expect(invokes.map((st) => st.Resource)).toEqual([SOURCES.map(FN)]);
      const sends = statements.filter((st) => [st.Action].flat().includes('sqs:SendMessage'));
      expect(sends.map((st) => JSON.stringify(st.Resource)).sort()).toEqual([expect.stringContaining('ExportAllScheduleDlq'), expect.stringContaining('Requests')]);
      expect(JSON.stringify(statements)).not.toContain('s3:PutObject');
    });
  });
});

// Step Functions has no resource-based policy, so only identity policies can start a machine: the
// test reads every StartExecution grant in the stack.
describe('ExportAll and IngestSource wired into RagIngestionStack', () => {
  const wired = synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' });
  const machineId = (prefix: string) => Object.keys(wired.findResources('AWS::StepFunctions::StateMachine')).find((id) => id.startsWith(prefix))!;

  it('only the queue consumer may start IngestSource, and only the schedule role may start ExportAll', () => {
    const grants = startExecutionGrants(wired);
    expect(grants).toHaveLength(2);
    expect(grants.find((g) => JSON.stringify(g.resource) === JSON.stringify({ Ref: machineId('IngestSource') }))?.role)
      .toMatch(/^IngestSourceConsumerServiceRole/);
    expect(grants.find((g) => JSON.stringify(g.resource) === JSON.stringify({ Ref: machineId('ExportAll') }))?.role)
      .toMatch(/^ExportAllScheduleRole/);
    const trust = Object.entries(wired.findResources('AWS::IAM::Role')).find(([id]) => id.startsWith('ExportAllScheduleRole'))![1];
    expect(JSON.stringify(trust.Properties.AssumeRolePolicyDocument)).toContain('scheduler.amazonaws.com');
    expect(JSON.stringify(trust.Properties.AssumeRolePolicyDocument)).toContain('aws:SourceAccount');
  });

  // A batch is retried only when the exporter refused it; reserved concurrency 1 makes a 2nd call a refusal.
  it('each exporter has reserved concurrency 1', () => {
    const reserved = Object.values(wired.findResources('AWS::Lambda::Function'))
      .filter((fn) => String(fn.Properties?.Handler).endsWith('_export.handler.lambda_handler'))
      .map((fn) => fn.Properties.ReservedConcurrentExecutions);
    expect(reserved).toEqual([1, 1]);
  });

  it('the corpus bucket is unchanged: no event notification; the request travels by SQS only', () => {
    const [bucket] = Object.entries(wired.findResources('AWS::S3::Bucket')).filter(([id]) => id.startsWith('CorpusBucket'));
    expect(bucket![1].Properties.NotificationConfiguration).toBeUndefined();
    expect(wired.findResources('Custom::S3BucketNotifications')).toEqual({});
    wired.resourceCountIs('AWS::Events::Rule', 0);
  });

  it('SyncNoRedrive denies states:RedriveExecution on the executions of both machines (D25)', () => {
    const [policy] = Object.entries(wired.findResources('AWS::IAM::ManagedPolicy')).filter(([id]) => id.startsWith('SyncNoRedrive'));
    expect(policy, 'the SyncNoRedrive managed policy').toBeDefined();
    const statements = policy![1].Properties.PolicyDocument.Statement as { Effect: string; Action: string; Resource: unknown[] }[];
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ Effect: 'Deny', Action: 'states:RedriveExecution' });
    const resources = JSON.stringify(statements[0]!.Resource);
    for (const prefix of ['ExportAll', 'IngestSource']) expect(resources).toContain(machineId(prefix));
    expect(resources.match(/:execution:/g)).toHaveLength(2);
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
