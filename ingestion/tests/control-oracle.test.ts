// The Python decision oracle for the control path: fixtures/oracle/control.json holds the decisions the Python
// lock, acceptance, finalisation and consumer make for scenario sequences over fake tables
// (ingestion/oracle/gen_control_oracle.py). This test replays the same steps on ingestion/aws and
// ingestion/handlers and expects the same decisions: the outcome, the error name, the control table after the
// step, the condition expressions sent, the inspections asked, the metrics put and the runs started. It needs
// no Python. Bytes are not compared (D2).
//
// Where TypeScript deliberately decides otherwise, the step is in TS_DIFFERS with its reason and the TypeScript
// value. A listed step that no longer differs fails, so the list stays true.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { utcIso } from '../core/formats.js';
import { DynamoSourceLock } from '../aws/source-lock.js';
import { InspectionFailed, type Execution } from '../core/source-record.js';
import { accept, acquire } from '../handlers/accept-index-request.js';
import { finalise } from '../handlers/finalise-index.js';
import { handle } from '../handlers/index-consumer.js';
import {
  FakeControlTable, FakeMetrics, FakeSfn, cancelled, executionExists, quietLogs,
} from './support/fake-control.js';

// The oracle is plain JSON written by Python. Its shape is pinned by the generator, not by TypeScript.
type Json = any;
const ORACLE = JSON.parse(readFileSync(new URL('../fixtures/oracle/control.json', import.meta.url), 'utf8')) as { scenarios: Json[] };

const DATA_SOURCES = { gitlab: 'DSGITLAB01', confluence: 'DSCONFLUENCE01' };
const STATE_MACHINE = 'arn:aws:states:eu-west-1:111111111111:stateMachine:IndexSource';
const METRIC = { namespace: 'RagIngestion/Sync', name: 'LastCompleteSyncUpdated' };

const WHY_EVENT = 'D2: the Python `ValueError` of a malformed event is the named `InvalidEvent` (R6); Step Functions and the alarm '
  + 'show the name.';
const WHY_RECORD = 'D2: the Python `KeyError` or `ValueError` of a stored record that nobody can inspect is the named '
  + '`LockRecordInvalid` (R6). The record is kept, as before.';
const WHY_MESSAGE = 'D2: the Python `ValueError` of a malformed message is the named `RequestRejected` (R6); the message still '
  + 'fails and reaches the DLQ.';

/** Steps where TypeScript deliberately decides otherwise: `scenario/label` to the reason and the TypeScript fields. */
const TS_DIFFERS: Record<string, { reason: string; ts: Json }> = {
  'a record without the current fields is kept/schedule after FAILED': { reason: WHY_RECORD, ts: { error: 'LockRecordInvalid' } },
  'an unknown owner prefix is kept/schedule after FAILED': { reason: WHY_RECORD, ts: { error: 'LockRecordInvalid' } },
  'an incomplete import is never committed/not complete': { reason: WHY_EVENT, ts: { error: 'InvalidEvent' } },
  'an incomplete import is never committed/no job id': { reason: WHY_EVENT, ts: { error: 'InvalidEvent' } },
  'acquire event with a configured and an unconfigured source/unconfigured': { reason: WHY_EVENT, ts: { error: 'InvalidEvent' } },
  'finalise refuses malformed outcomes/no result': { reason: WHY_EVENT, ts: { error: 'InvalidEvent' } },
  'finalise refuses malformed outcomes/two results': { reason: WHY_EVENT, ts: { error: 'InvalidEvent' } },
  'finalise refuses malformed outcomes/a job that has not ended': { reason: WHY_EVENT, ts: { error: 'InvalidEvent' } },
  'consume a duplicate/different input': {
    reason: 'D2: the Python `ValueError` of a run that exists with another request is the named `RunConflict` (R6).',
    ts: { error: 'RunConflict' },
  },
  'consume refuses/no source': { reason: WHY_MESSAGE, ts: { error: 'RequestRejected' } },
  'consume refuses/empty importId': { reason: WHY_MESSAGE, ts: { error: 'RequestRejected' } },
  'consume refuses/a list': { reason: WHY_MESSAGE, ts: { error: 'RequestRejected' } },
};

const named = (name: string, message: string): Error => Object.assign(new Error(message), { name });

/** The answer of an inspection in a step: a value, `{raises}` (a failed inspection) or "forbidden". */
function answer(spec: Json, kind: string): unknown {
  if (spec === 'forbidden') throw new Error('no inspection is needed');
  if (typeof spec === 'object' && spec !== null) throw new InspectionFailed(`${kind} failed`);
  return spec;
}

/** Finalisation commits at the wall clock: an `indexedAt` written since the scenario began is recorded as `<now>`. */
function maskClock(value: Json, low: string, high: string): Json {
  if (Array.isArray(value)) return value.map((v) => maskClock(v, low, high));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'indexedAt' && typeof v === 'string' && v >= low && v <= high
    ? '<now>' : maskClock(v, low, high)]));
}

/** The TypeScript twin of `Sim.run` in the generator: 1 step on a fresh set of doubles over the shared table. */
async function replay(steps: Json[]): Promise<Json[]> {
  const table = new FakeControlTable();
  const lock = new DynamoSourceLock(table, table.name, { importSeconds: 45000, indexSeconds: 86400, drainSeconds: 960 });
  const results: Json[] = [];
  const began = utcIso(new Date());
  for (const step of steps) {
    const mark = table.conditions.length;
    const inspected: unknown[] = [];
    let metrics = new FakeMetrics();
    let sfn = new FakeSfn();
    const now = step.now === undefined ? undefined : new Date(step.now);
    const previous = (arn: string): unknown => {
      inspected.push(['describe', arn]);
      return answer(step.describe ?? 'forbidden', 'DescribeExecution');
    };
    const job = (jobId: string | undefined): unknown => {
      inspected.push(['job', jobId ?? null]);
      return answer(step.job ?? 'forbidden', 'Bedrock');
    };
    let record: Json = {};
    try {
      record.outcome = await run();
    } catch (error) {
      record.error = (error as Error).name;
    }
    record.table = table.snapshot();
    record.conditions = table.conditions.slice(mark);
    record.inspected = inspected;
    record.metrics = metrics.calls;
    record.starts = sfn.starts.map((s) => ({ stateMachineArn: s.stateMachineArn, name: s.name, input: JSON.parse(s.input as string) }));
    record = maskClock(record, began, '9999');
    results.push(JSON.parse(JSON.stringify('error' in record ? record : { ...record, outcome: record.outcome ?? null })));

    async function run(): Promise<unknown> {
      switch (step.op) {
        case 'acquire':
          return lock.acquireImport(step.source, step.execution as Execution, previous as never, job as never, now);
        case 'takeOver':
          return lock.takeOver(step.source, step.importId, step.execution as Execution, now);
        case 'set':
          table.items.set(step.key, { ...step.item });
          return null;
        case 'patch':
          table.items.set(step.key, { ...table.items.get(step.key), ...step.patch });
          return null;
        case 'remove':
          table.items.delete(step.key);
          return null;
        case 'commit':
          return lock.commit(step.source, step.owner, step.request, step.jobId, now);
        case 'release':
          return lock.release(step.source, step.owner);
        case 'failNextTransaction':
          table.failNext(cancelled(step.reasons), 'TransactWrite');
          return null;
        case 'accept':
          return accept({ request: step.request, execution: step.execution }, DATA_SOURCES, lock, now);
        case 'acquireEvent':
          return acquire({ source: step.source, execution: step.execution }, DATA_SOURCES, lock, previous as never, (dataSource, jobId) => {
            inspected.push(['dataSource', dataSource]);
            return job(jobId) as boolean;
          }, now);
        case 'finalise': {
          metrics = new FakeMetrics(step.metricFails ? named('ConnectionError', 'metric unavailable') : undefined);
          const active = (source: string): unknown => {
            inspected.push(['activeJob', source]);
            return answer(step.active ?? 'forbidden', 'Bedrock');
          };
          return finalise({ request: step.request, execution: step.execution, ...step.outcome }, lock, metrics, active as never, METRIC);
        }
        case 'consume': {
          const startError = step.startError === 'already' ? executionExists() : step.startError === 'runtime' ? named('RuntimeError', 'throttled') : undefined;
          sfn = new FakeSfn(() => 'RUNNING', startError, JSON.stringify(step.existingInput ?? { request: step.body }));
          return handle({ Records: [{ messageId: 'm1', body: JSON.stringify(step.body) }] }, sfn, STATE_MACHINE);
        }
        default:
          throw new Error(`unknown op ${String(step.op)}`);
      }
    }
  }
  return results;
}

beforeEach(() => {
  quietLogs();
});

describe('control oracle', () => {
  it('has the scenarios', () => {
    expect(ORACLE.scenarios.length).toBeGreaterThan(60);
    expect(new Set(ORACLE.scenarios.map((s) => s.name)).size).toBe(ORACLE.scenarios.length);
  });

  for (const scenario of ORACLE.scenarios) {
    it(scenario.name, async () => {
      const results = await replay(scenario.steps);
      scenario.steps.forEach((step: Json, i: number) => {
        const key = `${scenario.name}/${step.label}`;
        const python = step.result;
        const actual = results[i];
        const differs = TS_DIFFERS[key];
        if (!differs) {
          expect(actual, key).toEqual(python);
          return;
        }
        for (const [field, value] of Object.entries(differs.ts)) {
          expect(actual[field], `${key} ${field}: ${differs.reason}`).toEqual(value);
          expect(actual[field], `${key} ${field} no longer differs: remove it from TS_DIFFERS`).not.toEqual(python[field]);
        }
        const rest = (o: Json): Json => Object.fromEntries(Object.entries(o).filter(([k]) => !(k in differs.ts)));
        expect(rest(actual), key).toEqual(rest(python));
      });
    });
  }

  it('every TS_DIFFERS entry names a step of the oracle', () => {
    const keys = new Set(ORACLE.scenarios.flatMap((s) => s.steps.map((step: Json) => `${s.name}/${step.label}`)));
    for (const key of Object.keys(TS_DIFFERS)) expect(keys.has(key), key).toBe(true);
  });
});
