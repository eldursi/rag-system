// Architecture test (D-133): the ExportAll machine and its wiring into RagIngestionStack, run in the ASL
// simulator. This is the 1 home for ExportAll's paths, including its per-source branch (sync-steps.ts).
// IngestAll's paths: ingest-all-construct.test.ts. The schedule: architecture/sync-cadence.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { StateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import { ExportAll } from '../../infra/constructs/export-all-construct.js';
import { synthIngestion } from '../support/synth.js';
import { definitions, simulate, TaskFailure, type AslDefinition, type AslState, type TaskCall } from '../support/asl-simulator.js';
import { testApp } from '../support/test-app.js';

const SOURCES = ['gitlab', 'confluence'] as const;
const EXPORT = { exportComplete: true, snapshotCapturedAt: '2026-11-19T03:00:04.123Z', heldBack: 0, stale: 0 };
const INGEST_ARN = 'arn:aws:states:eu-west-1:111111111111:stateMachine:IngestAll';
const EXECUTION = 'arn:aws:states:eu-west-1:111111111111:execution:Machine:exec-1';
const OWNER = "States.Format('export#{}', $$.Execution.Name)";

const stack = new Stack(testApp(), 'SyncMachinesTest', { env: { account: '111111111111', region: 'eu-west-1' } });
new ExportAll(stack, 'ExportAll', {
  topic: new Topic(stack, 'Ops'),
  ingestAll: StateMachine.fromStateMachineArn(stack, 'IngestAll', INGEST_ARN),
  branches: SOURCES.map((source) => ({
    source,
    exportFn: LambdaFunction.fromFunctionArn(stack, `Fn-${source}`, `arn:aws:lambda:eu-west-1:111111111111:function:${source}`),
  })),
});
const template = Template.fromStack(stack);
const DEF: AslDefinition = Object.values(definitions(template))[0]!;

const plan = (n: number) => Array.from({ length: n }, (_, index) => ({ index, scopes: [`scope-${index}`] }));
// A green exporter; `override` replaces the answer of 1 state (throw a TaskFailure to fail it).
function exporter(override: (call: TaskCall) => unknown = () => undefined, batches: Record<string, number> = {}) {
  return (call: TaskCall): unknown => {
    const answer = override(call);
    if (answer !== undefined) return answer;
    const kind = call.state.replace(/-(gitlab|confluence)$/, '');
    if (kind === 'AddLock') return { acquired: true, batches: plan(batches[call.state.split('-')[1]!] ?? 2) };
    if (kind === 'ExportBatch') return { index: (call.input as { index: number }).index, complete: true, heldBack: 0, stale: 0 };
    if (kind === 'Summarise') {
      // As ingestion/common/protocol.py `summarise`: any incomplete batch makes the source incomplete.
      const all = (call.input as { batches: { complete: boolean }[] }).batches.every((b) => b.complete);
      return { outcome: all ? 'ok' : 'incomplete', export: { ...EXPORT, exportComplete: all } };
    }
    return {};
  };
}
const callsTo = (calls: TaskCall[], state: string) => calls.filter((c) => c.state === state);
const names = (calls: TaskCall[], re: RegExp) => calls.filter((c) => re.test(c.state)).map((c) => c.state);
type Email = { Message: { source: string; error: string; execution: string } };
const email = (c: TaskCall) => (c.input as Email).Message;

describe('ExportAll', () => {
  it('both ok: IngestAll starts with the same name and the version 2 input; no email', () => {
    const run = simulate(DEF, exporter());
    expect(run.end).toEqual({ state: 'ExportAllSucceeded', type: 'Succeed' });
    expect(callsTo(run.calls, 'StartIngestAll').length).toBe(1);
    expect(callsTo(run.calls, 'StartIngestAll')[0]!.input).toMatchObject({
      StateMachineArn: INGEST_ARN,
      Name: 'exec-1',
      Input: { version: 2, sources: SOURCES.map((source) => ({ source, outcome: 'ok', export: EXPORT })) },
    });
    expect(names(run.calls, /^Notify/)).toEqual([]);
  });

  it('each exporter call carries its action, the export owner and the source', () => {
    const run = simulate(DEF, exporter());
    const owner = 'export#exec-1';
    expect(callsTo(run.calls, 'AddLock-gitlab')[0]!.input).toEqual({ action: 'acquire', owner, source: 'gitlab', plan: true });
    expect(callsTo(run.calls, 'ExportBatch-gitlab').map((c) => c.input))
      .toEqual(plan(2).map((b) => ({ action: 'exportBatch', owner, source: 'gitlab', ...b })));
    expect(callsTo(run.calls, 'Summarise-gitlab')[0]!.input).toEqual({
      action: 'summarise', owner, source: 'gitlab', startedAt: EXPORT.snapshotCapturedAt,
      batches: [0, 1].map((index) => ({ index, complete: true, heldBack: 0, stale: 0 })),
    });
    expect(callsTo(run.calls, 'RemoveLock-gitlab')[0]!.input).toEqual({ action: 'release', owner, source: 'gitlab' });
  });

  // D-136 (ING-1): a Lambda timeout (Sandbox.Timedout, or Lambda.Unknown in older runtimes) or a Task
  // timeout ends only that batch. Later batches run, summarise says incomplete, IngestAll ingests.
  for (const error of ['Sandbox.Timedout', 'Lambda.Unknown', 'States.Timeout']) {
    it(`GitLab batch 3 of 48 ends in ${error}: all 48 batches run, no release, outcome incomplete, IngestAll starts`, () => {
      const run = simulate(DEF, exporter(({ state, input }) => {
        if (state === 'ExportBatch-gitlab' && (input as { index: number }).index === 2) throw new TaskFailure(error);
        return undefined;
      }, { gitlab: 48 }));
      expect(callsTo(run.calls, 'ExportBatch-gitlab').length).toBe(48);
      expect(callsTo(run.calls, 'ReleaseLockOnFailure-gitlab')).toEqual([]);
      expect(names(run.calls, /^Notify/)).toEqual([]);
      const batches = (callsTo(run.calls, 'Summarise-gitlab')[0]!.input as { batches: unknown[] }).batches;
      expect(batches[2]).toEqual({ index: 2, complete: false, heldBack: 0, stale: 0 });
      expect(batches.filter((b) => (b as { complete: boolean }).complete).length).toBe(47);
      expect(callsTo(run.calls, 'RemoveLock-gitlab').length).toBe(1);
      expect((callsTo(run.calls, 'StartIngestAll')[0]!.input as { Input: { sources: unknown[] } }).Input.sources).toEqual([
        { source: 'gitlab', outcome: 'incomplete', export: { ...EXPORT, exportComplete: false } },
        { source: 'confluence', outcome: 'ok', export: EXPORT },
      ]);
      expect(run.end).toEqual({ state: 'ExportAllSucceeded', type: 'Succeed' });
    });
  }

  it('any other batch error (LockLost) still stops the source: later batches never start, 1 release, IngestAll still starts', () => {
    const run = simulate(DEF, exporter(({ state, input }) => {
      if (state === 'ExportBatch-gitlab' && (input as { index: number }).index === 2) throw new TaskFailure('LockLost');
      return undefined;
    }, { gitlab: 48 }));
    expect(callsTo(run.calls, 'ExportBatch-gitlab').length).toBe(3);
    expect(names(run.calls, /-gitlab$/).slice(-2)).toEqual(['ReleaseLockOnFailure-gitlab', 'NotifyFailure-gitlab']);
    const notify = callsTo(run.calls, 'NotifyFailure-gitlab')[0]!;
    expect(email(notify)).toEqual({ source: 'gitlab', error: 'LockLost', execution: EXECUTION });
    expect((notify.input as { Subject: string }).Subject).toBe('RAG sync: export failed (gitlab)');
    expect(callsTo(run.calls, 'ExportBatch-confluence').length).toBe(2);
    expect(callsTo(run.calls, 'StartIngestAll').length).toBe(1);
    expect((callsTo(run.calls, 'StartIngestAll')[0]!.input as { Input: { sources: unknown[] } }).Input.sources)
      .toEqual([{ source: 'gitlab', outcome: 'failed' }, { source: 'confluence', outcome: 'ok', export: EXPORT }]);
    expect(run.end.state).toBe('ExportAllFailed'); // AnyExportFailed? after the start
  });

  it('lock held: Skipped, no SNS call; every source skipped starts no IngestAll and succeeds', () => {
    const held = simulate(DEF, exporter(({ state }) => (state === 'AddLock-gitlab' ? { acquired: false, heldBy: 'ingest#x' } : undefined)));
    expect(names(held.calls, /^Notify/)).toEqual([]);
    expect(names(held.calls, /-gitlab$/)).toEqual(['AddLock-gitlab']);
    expect(callsTo(held.calls, 'StartIngestAll').length).toBe(1);
    const all = simulate(DEF, exporter(({ state }) => (state.startsWith('AddLock-') ? { acquired: false, heldBy: 'ingest#x' } : undefined)));
    expect(callsTo(all.calls, 'StartIngestAll')).toEqual([]);
    expect(all.end).toEqual({ state: 'ExportAllSucceeded', type: 'Succeed' });
  });

  it('AddLock throttled past the retrier: Skipped, no release, no email', () => {
    const run = simulate(DEF, exporter(({ state }) => {
      if (state === 'AddLock-gitlab') throw new TaskFailure('Lambda.TooManyRequestsException');
      return undefined;
    }));
    expect(callsTo(run.calls, 'AddLock-gitlab').length).toBe(7);
    expect(names(run.calls, /^(ReleaseLockOnFailure|Notify)/)).toEqual([]);
  });

  it('a malformed acquire result goes to the failure path with a named error, never States.Runtime', () => {
    const run = simulate(DEF, exporter(({ state }) => (state === 'AddLock-gitlab' ? { acquired: true } : undefined)));
    expect(email(callsTo(run.calls, 'NotifyFailure-gitlab')[0]!).error).toBe('UnexpectedResult');
    expect((callsTo(run.calls, 'StartIngestAll')[0]!.input as { Input: { sources: unknown[] } }).Input.sources[0])
      .toEqual({ source: 'gitlab', outcome: 'failed' });
  });

  it('summarise says failed: release on the failure path, email, outcome failed', () => {
    const run = simulate(DEF, exporter(({ state }) => (state === 'Summarise-gitlab' ? { outcome: 'failed' } : undefined)));
    expect(callsTo(run.calls, 'RemoveLock-gitlab')).toEqual([]);
    expect(callsTo(run.calls, 'ReleaseLockOnFailure-gitlab').length).toBe(1);
    expect(callsTo(run.calls, 'NotifyFailure-gitlab').length).toBe(1);
    expect((callsTo(run.calls, 'StartIngestAll')[0]!.input as { Input: { sources: unknown[] } }).Input.sources[0])
      .toEqual({ source: 'gitlab', outcome: 'failed' });
  });

  it('a release throttled 3 times, then runs', () => {
    const run = simulate(DEF, exporter(({ state, attempt }) => {
      if (state === 'ExportBatch-gitlab') throw new TaskFailure('LockLost');
      if (state === 'ReleaseLockOnFailure-gitlab' && attempt < 3) throw new TaskFailure('Lambda.TooManyRequestsException');
      return undefined;
    }));
    expect(callsTo(run.calls, 'ReleaseLockOnFailure-gitlab').length).toBe(4);
  });

  it('the Exports catch: both releases in order, then NotifyExportsAborted, then ExportAllFailed', () => {
    expect(DEF.States.Exports!.Catch).toEqual([expect.objectContaining({ ErrorEquals: ['States.ALL'], Next: 'ReleaseOnAbort-gitlab' })]);
    // Enter the catch path as Step Functions does: the error sits at $.error.
    const run = simulate({ ...DEF, StartAt: 'ReleaseOnAbort-gitlab' }, exporter(), { input: { error: { Error: 'States.DataLimitExceeded' } } });
    expect(names(run.calls, /./)).toEqual(['ReleaseOnAbort-gitlab', 'ReleaseOnAbort-confluence', 'NotifyExportsAborted']);
    expect(callsTo(run.calls, 'ReleaseOnAbort-confluence')[0]!.input).toEqual({ action: 'release', owner: 'export#exec-1', source: 'confluence' });
    expect(email(callsTo(run.calls, 'NotifyExportsAborted')[0]!)).toEqual({ source: 'all', error: 'States.DataLimitExceeded', execution: EXECUTION });
    expect(run.end.state).toBe('ExportAllFailed');
  });

  it('StartIngestAll returns ExecutionAlreadyExists: counted as started, never retried', () => {
    const run = simulate(DEF, exporter(({ state }) => {
      if (state === 'StartIngestAll') throw new TaskFailure('StepFunctions.ExecutionAlreadyExistsException');
      return undefined;
    }));
    // D-132 item 2: States.TaskFailed also matches this error, so a 0-attempt retrier sits first.
    expect(DEF.States.StartIngestAll!.Retry![0]).toMatchObject({ ErrorEquals: ['StepFunctions.ExecutionAlreadyExistsException'], MaxAttempts: 0 });
    expect(callsTo(run.calls, 'StartIngestAll').length).toBe(1);
    expect(names(run.calls, /^Notify/)).toEqual([]);
    expect(run.end).toEqual({ state: 'ExportAllSucceeded', type: 'Succeed' });
  });

  // D-132 item 3: no branch state can fail the Parallel by itself (every Task has a Catch), so the
  // test removes 1 Catch from a copy of the definition to make a branch fail as an uncaught error
  // would. The Exports catch must then run both releases and the email, in order.
  it('a branch that fails uncaught: the Exports catch releases both sources, then emails', () => {
    const branches = DEF.States.Exports!.Branches!.map((b, i) => (i !== 0 ? b : {
      ...b, States: { ...b.States, 'NotifyFailure-gitlab': { ...b.States['NotifyFailure-gitlab']!, Catch: undefined, Retry: undefined } },
    }));
    const def = { ...DEF, States: { ...DEF.States, Exports: { ...DEF.States.Exports!, Branches: branches } } };
    const run = simulate(def, exporter(({ state }) => {
      if (state === 'ExportBatch-gitlab') throw new TaskFailure('LockLost');
      if (state === 'NotifyFailure-gitlab') throw new TaskFailure('SNS.InternalErrorException');
      return undefined;
    }));
    expect(names(run.calls, /^(ReleaseOnAbort|NotifyExportsAborted)/))
      .toEqual(['ReleaseOnAbort-gitlab', 'ReleaseOnAbort-confluence', 'NotifyExportsAborted']);
    expect(email(callsTo(run.calls, 'NotifyExportsAborted')[0]!).error).toBe('SNS.InternalErrorException');
    expect(callsTo(run.calls, 'StartIngestAll')).toEqual([]);
    expect(run.end.state).toBe('ExportAllFailed');
  });

  it('StartIngestAll fails: 1 email, no release call, IngestAllNotStarted', () => {
    const run = simulate(DEF, exporter(({ state }) => {
      if (state === 'StartIngestAll') throw new TaskFailure('States.TaskFailed');
      return undefined;
    }));
    expect(names(run.calls, /^Notify/)).toEqual(['NotifyIngestNotStarted']);
    expect(email(callsTo(run.calls, 'NotifyIngestNotStarted')[0]!)).toEqual({ source: 'all', error: 'States.TaskFailed', execution: EXECUTION });
    expect(names(run.calls, /^Release/)).toEqual([]);
    expect(run.end.state).toBe('IngestAllNotStarted');
  });

  describe('structure', () => {
    const flatten = (def: AslDefinition): [string, AslState][] =>
      Object.entries(def.States).flatMap(([n, s]): [string, AslState][] =>
        [[n, s], ...[...(s.Branches ?? []), ...(s.ItemProcessor ? [s.ItemProcessor] : [])].flatMap(flatten)]);
    const all = flatten(DEF);
    const tasks = all.filter(([, s]) => s.Type === 'Task');
    const lambdaTasks = tasks.filter(([, s]) => JSON.stringify(s.Resource).includes(':lambda:'));
    const payload = (s: AslState) => s.Parameters as Record<string, string>; // payloadResponseOnly: no Payload wrapper

    it('each iteration is 1 Task and 1 timeout Pass; ExportBatch retries only Lambda.TooManyRequestsException (D-136)', () => {
      const map = DEF.States.Exports!.Branches![0]!.States['ExportBatches-gitlab']!;
      expect(Object.keys(map.ItemProcessor!.States).sort()).toEqual(['BatchTimedOut-gitlab', 'ExportBatch-gitlab']);
      const batch = map.ItemProcessor!.States['ExportBatch-gitlab']!;
      expect(batch.Retry!.map((r) => r.ErrorEquals)).toEqual([['Lambda.TooManyRequestsException']]);
      // Only the timeouts: LockLost and every other error must still fail the Map and release the lock.
      expect(batch.Catch).toEqual([
        { ErrorEquals: ['Sandbox.Timedout', 'Lambda.Unknown', 'States.Timeout'], ResultPath: null, Next: 'BatchTimedOut-gitlab' },
      ]);
      expect(map.ItemProcessor!.States['BatchTimedOut-gitlab']!.Type).toBe('Pass');
    });

    it('ExportBatch has a 960 s Task timeout; every other exporter Task 30 s', () => {
      for (const [name, s] of lambdaTasks) expect(s.TimeoutSeconds, name).toBe(name.startsWith('ExportBatch-') ? 960 : 30);
    });

    it('every exporter Task has EXPORTER_BUSY_RETRY with no jitter', () => {
      expect(lambdaTasks.length).toBe(SOURCES.length * 6);
      for (const [name, s] of lambdaTasks) {
        expect(s.Retry, name).toContainEqual(expect.objectContaining({ ErrorEquals: ['Lambda.TooManyRequestsException'], JitterStrategy: 'NONE' }));
      }
    });

    it('every owner is States.Format(export#{}, execution name)', () => {
      for (const [name, s] of lambdaTasks.filter(([n]) => !n.startsWith('ExportBatch-'))) expect(payload(s)['owner.$'], name).toBe(OWNER);
      const maps = all.filter(([, s]) => s.Type === 'Map');
      expect(maps.length).toBe(2);
      for (const [name, s] of maps) expect((s.ItemSelector as Record<string, string>)['owner.$'], name).toBe(OWNER);
    });

    it('every Choice comparison sits behind IsPresent', () => {
      const choices = all.filter(([, s]) => s.Type === 'Choice');
      expect(choices.length).toBeGreaterThan(0);
      const leaves = (rule: Record<string, unknown>): Record<string, unknown>[] =>
        ((rule.And ?? rule.Or) as Record<string, unknown>[] | undefined)?.flatMap(leaves) ?? [rule];
      for (const [name, s] of choices) {
        for (const rule of s.Choices!) {
          const all = leaves(rule);
          const guarded = new Set(all.filter((r) => 'IsPresent' in r).map((r) => r.Variable));
          for (const r of all.filter((x) => !('IsPresent' in x))) expect(guarded.has(r.Variable), `${name} ${String(r.Variable)}`).toBe(true);
        }
      }
    });

    it('every SNS message has exactly source, error and execution', () => {
      const sns = tasks.filter(([, s]) => JSON.stringify(s.Resource).includes(':sns:'));
      expect(sns.length).toBe(SOURCES.length + 2);
      for (const [name, s] of sns) {
        const message = (s.Parameters as { Message: Record<string, string> }).Message;
        expect(Object.keys(message).map((k) => k.replace(/\.\$$/, '')).sort(), name).toEqual(['error', 'execution', 'source']);
      }
    });

    it('the machine times out after 24 h; only its own role may start IngestAll', () => {
      expect((DEF as AslDefinition & { TimeoutSeconds: number }).TimeoutSeconds).toBe(86_400);
      const starters = startExecutionGrants(template);
      expect(starters.filter((g) => JSON.stringify(g.resource).includes(INGEST_ARN)).map((g) => g.role))
        .toEqual([expect.stringMatching(/^ExportAllMachineRole/)]);
    });
  });
});

// Step Functions has no resource-based policy, so only identity policies can start a machine: the
// test reads every StartExecution grant in the stack.
describe('ExportAll and IngestAll wired into RagIngestionStack', () => {
  const wired = synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' });
  const machineId = (prefix: string) => Object.keys(wired.findResources('AWS::StepFunctions::StateMachine')).find((id) => id.startsWith(prefix))!;

  it('only the ExportAll role may start IngestAll, and only the schedule role may start ExportAll', () => {
    const grants = startExecutionGrants(wired);
    expect(grants).toHaveLength(2);
    expect(grants.find((g) => JSON.stringify(g.resource) === JSON.stringify({ Ref: machineId('IngestAll') }))?.role)
      .toMatch(/^ExportAllMachineRole/);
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

  it('SyncNoRedrive denies states:RedriveExecution on the executions of both machines (D25)', () => {
    const [policy] = Object.entries(wired.findResources('AWS::IAM::ManagedPolicy')).filter(([id]) => id.startsWith('SyncNoRedrive'));
    expect(policy, 'the SyncNoRedrive managed policy').toBeDefined();
    const statements = policy![1].Properties.PolicyDocument.Statement as { Effect: string; Action: string; Resource: unknown[] }[];
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ Effect: 'Deny', Action: 'states:RedriveExecution' });
    const resources = JSON.stringify(statements[0]!.Resource);
    for (const prefix of ['ExportAll', 'IngestAll']) expect(resources).toContain(machineId(prefix));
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
