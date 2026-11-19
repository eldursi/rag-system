// Pins design 69 v5.3 section 4.2 and slice 69c (D-130): the ExportAll machine, built but not wired.
// The IngestAll cases join this file in slice 69d. Runs the synthesized definition in the ASL simulator.
import { describe, it, expect } from 'vitest';
import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { StateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import { ExportAll } from '../../infra/constructs/export-all-construct.js';
import { buildApp } from '../../infra/app.js';
import { definitions, simulate, TaskFailure, type AslDefinition, type AslState, type TaskCall } from '../support/asl-simulator.js';

const SOURCES = ['gitlab', 'confluence'] as const;
const EXPORT = { exportComplete: true, snapshotCapturedAt: '2026-11-19T03:00:04.123Z', quarantined: 0, stale: 0 };
const INGEST_ARN = 'arn:aws:states:eu-west-1:111111111111:stateMachine:IngestAll';
const EXECUTION = 'arn:aws:states:eu-west-1:111111111111:execution:Machine:exec-1';
const OWNER = "States.Format('export#{}', $$.Execution.Name)";

const stack = new Stack(new App(), 'SyncMachinesTest', { env: { account: '111111111111', region: 'eu-west-1' } });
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
    if (kind === 'ExportBatch') return { index: (call.input as { index: number }).index, complete: true, quarantined: 0, stale: 0 };
    if (kind === 'Summarise') return { outcome: 'ok', export: EXPORT };
    return {};
  };
}
const callsTo = (calls: TaskCall[], state: string) => calls.filter((c) => c.state === state);
const names = (calls: TaskCall[], re: RegExp) => calls.filter((c) => re.test(c.state)).map((c) => c.state);
type Email = { Message: { source: string; error: string; execution: string } };
const email = (c: TaskCall) => (c.input as Email).Message;

describe('ExportAll (design 69 v5.3, slice 69c)', () => {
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

  it('GitLab batch 3 of 48 times out: batches 4 to 48 never start, 1 release, Confluence ok, IngestAll still starts', () => {
    const run = simulate(DEF, exporter(({ state, input }) => {
      if (state === 'ExportBatch-gitlab' && (input as { index: number }).index === 2) throw new TaskFailure('States.Timeout');
      return undefined;
    }, { gitlab: 48 }));
    expect(callsTo(run.calls, 'ExportBatch-gitlab').length).toBe(3);
    expect(callsTo(run.calls, 'ReleaseLockOnFailure-gitlab').length).toBe(1);
    expect(callsTo(run.calls, 'ExportBatch-confluence').length).toBe(2);
    expect(callsTo(run.calls, 'StartIngestAll').length).toBe(1);
    expect((callsTo(run.calls, 'StartIngestAll')[0]!.input as { Input: { sources: unknown[] } }).Input.sources)
      .toEqual([{ source: 'gitlab', outcome: 'failed' }, { source: 'confluence', outcome: 'ok', export: EXPORT }]);
    expect(run.end.state).toBe('ExportAllFailed'); // AnyExportFailed? after the start
  });

  it('lock held: Skipped, no SNS call; every source skipped starts no IngestAll and succeeds', () => {
    const held = simulate(DEF, exporter(({ state }) => (state === 'AddLock-gitlab' ? { acquired: false, heldBy: 'ingest#x' } : undefined)));
    expect(names(held.calls, /^Notify/)).toEqual([]);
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

  it('a release throttled 3 times, then runs', () => {
    const run = simulate(DEF, exporter(({ state, attempt }) => {
      if (state === 'ExportBatch-gitlab') throw new TaskFailure('Lambda.Unknown');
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

  it('StartIngestAll returns ExecutionAlreadyExists: counted as started', () => {
    const run = simulate(DEF, exporter(({ state }) => {
      if (state === 'StartIngestAll') throw new TaskFailure('StepFunctions.ExecutionAlreadyExistsException');
      return undefined;
    }));
    expect(names(run.calls, /^Notify/)).toEqual([]);
    expect(run.end).toEqual({ state: 'ExportAllSucceeded', type: 'Succeed' });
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

    it('each iteration is 1 Task; ExportBatch retries only Lambda.TooManyRequestsException', () => {
      const map = DEF.States.Exports!.Branches![0]!.States['ExportBatches-gitlab']!;
      expect(Object.keys(map.ItemProcessor!.States)).toEqual(['ExportBatch-gitlab']);
      expect(map.ItemProcessor!.States['ExportBatch-gitlab']!.Retry!.map((r) => r.ErrorEquals)).toEqual([['Lambda.TooManyRequestsException']]);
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

    it('the machine times out after 24 h; only this role may start IngestAll', () => {
      expect((DEF as AslDefinition & { TimeoutSeconds: number }).TimeoutSeconds).toBe(86_400);
      const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));
      expect([...policies.matchAll(/states:StartExecution/g)].length).toBe(1);
      expect(policies).toContain(INGEST_ARN);
    });
  });

  it('is not wired: the deployed stacks hold no ExportAll state', () => {
    for (const s of buildApp({}).node.children.filter((c): c is Stack => c instanceof Stack)) {
      expect(JSON.stringify(Template.fromStack(s).toJSON())).not.toContain('ExportBatches-');
    }
  });
});
