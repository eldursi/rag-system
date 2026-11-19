// Fitness test file (author-owned, D-70 / ticket 49): the sync machines write no source record.
// Changed on purpose in design 69 slice 69e (D-133): IngestAll commits, ExportAll only releases.
//
// The engine (ingestion/common/lease.py) is the only writer of `lock#<source>` and
// `source#<source>`. IngestAll invokes it with `commit` after a COMPLETE job with zero document
// failures and a complete export, and with `release` on every other path. ExportAll invokes it only to
// add and remove its own hold. These assertions read the synthesized state graph, so a second, laxer
// path to the commit fails here.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';

type State = Record<string, unknown> & {
  Type: string;
  Next?: string;
  Default?: string;
  Resource?: string;
  Choices?: Record<string, unknown>[];
  Catch?: { Next: string }[];
  Parameters?: Record<string, unknown>;
  Branches?: { States: Record<string, State> }[];
};

const template = Template.fromStack(buildIngestionStack(
  new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } }), false));

// The states of 1 machine, Parallel branches flattened in. Each CloudFormation token becomes its own
// JSON text (quotes swapped), so 2 states that name the same function compare equal.
function states(machine: 'ExportAll' | 'IngestAll'): Record<string, State> {
  const found = Object.entries(template.findResources('AWS::StepFunctions::StateMachine')).filter(([id]) => id.startsWith(machine));
  expect(found.length).toBe(1);
  const parts = (found[0]![1].Properties.DefinitionString as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
  const text = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p).replace(/"/g, "'"))).join('');
  const flat = (all: Record<string, State>): Record<string, State> =>
    Object.assign({}, all, ...Object.values(all).flatMap((s) => (s.Branches ?? []).map((b) => flat(b.States))));
  return flat((JSON.parse(text) as { States: Record<string, State> }).States);
}

// Every state that can transition into `target`, with the transition that does it.
function into(all: Record<string, State>, target: string): string[] {
  const from: string[] = [];
  for (const [name, s] of Object.entries(all)) {
    if (s.Next === target) from.push(`${name}.Next`);
    if (s.Default === target) from.push(`${name}.Default`);
    s.Choices?.forEach((c, i) => { if (c.Next === target) from.push(`${name}.Choices[${i}]`); });
    s.Catch?.forEach((c, i) => { if (c.Next === target) from.push(`${name}.Catch[${i}]`); });
  }
  return from;
}

const OWNER = (kind: string) => `States.Format('${kind}#{}', $$.Execution.Name)`;

describe('fitness: the engine is the only writer of the source record (D-70)', () => {
  const ingest = states('IngestAll');
  const exportAll = states('ExportAll');

  it('neither machine has a DynamoDB task; only IngestAll commits', () => {
    for (const all of [ingest, exportAll]) {
      const dynamo = Object.entries(all).filter(([, s]) => (s.Resource ?? '').includes(':dynamodb:'));
      expect(dynamo.map(([n]) => n)).toEqual([]);
    }
    expect(Object.values(exportAll).filter((s) => s.Parameters?.action === 'commit')).toEqual([]);
  });

  ['gitlab', 'confluence'].forEach((source, i) => {
    it(`${source}: the commit runs only after a COMPLETE job with zero failures and a complete export`, () => {
      // Exactly one way in: the completeness gate's true arm.
      expect(into(ingest, `CommitSource-${source}`)).toEqual([`ExportWasComplete?-${source}.Choices[0]`]);
      const complete = `$.sources[${i}].export.exportComplete`;
      expect(ingest[`ExportWasComplete?-${source}`]!.Choices).toEqual([{
        And: [{ Variable: complete, IsPresent: true }, { Variable: complete, BooleanEquals: true }],
        Next: `CommitSource-${source}`,
      }]);

      // And exactly one way into the gate: COMPLETE, statistic present, zero document failures.
      expect(into(ingest, `ExportWasComplete?-${source}`)).toEqual([`IngestionDone?-${source}.Choices[1]`]);
      const status = `$.${source}Status.Job.Status`;
      const failed = `$.${source}Status.Job.Statistics.NumberOfDocumentsFailed`;
      expect(ingest[`IngestionDone?-${source}`]!.Choices![1]).toEqual({
        And: [
          { Variable: status, IsPresent: true },
          { Variable: status, StringEquals: 'COMPLETE' },
          { Variable: failed, IsPresent: true },
          { Variable: failed, NumericEquals: 0 },
        ],
        Next: `ExportWasComplete?-${source}`,
      });
    });

    it(`${source}: commit and release are engine invocations carrying this run as owner`, () => {
      // payloadResponseOnly: the Resource is the function itself and the Parameters are the
      // payload. It is the same Lambda that exports the source: the engine.
      const engineFn = ingest[`AddLock-${source}`]!.Resource;
      expect(engineFn).toContain(source === 'gitlab' ? "'IngestionExportFn" : "'ConfluenceIngestionExportFn");
      expect(exportAll[`AddLock-${source}`]!.Resource).toBe(engineFn);
      const commit = ingest[`CommitSource-${source}`]!;
      expect(commit.Resource).toBe(engineFn);
      expect(commit.Parameters).toEqual({
        action: 'commit',
        'owner.$': OWNER('ingest'),
        source,
        'export.$': `$.sources[${i}].export`,
        'jobId.$': `$.${source}Job.JobId`,
      });
      // A refused commit (lock lost) alerts, then the failure path releases.
      expect(commit.Catch?.map((c) => c.Next)).toEqual([`NotifyFailure-${source}`]);
      expect(ingest[`NotifyFailure-${source}`]!.Next).toBe(`ReleaseLockOnFailure-${source}`);
      // D-134: an unknown job outcome alerts and holds the lock; it never reaches a release state.
      for (const task of ['GetIngestionJob', 'StartIngestionJob']) {
        expect(ingest[`${task}-${source}`]!.Catch?.at(-1)?.Next, task).toBe(`NotifyHold-${source}`);
      }
      expect(ingest[`NotifyHold-${source}`]!.Next).toBe(`Failed-${source}`);

      const releases: [Record<string, State>, string, string][] = [
        ...['ReleaseLock', 'ReleaseLockOnFailure', 'ReleaseLockKbBusy'].map((r): [Record<string, State>, string, string] => [ingest, r, 'ingest']),
        ...['RemoveLock', 'ReleaseLockOnFailure', 'ReleaseOnAbort'].map((r): [Record<string, State>, string, string] => [exportAll, r, 'export']),
      ];
      for (const [all, release, kind] of releases) {
        expect(all[`${release}-${source}`]!.Resource, release).toBe(engineFn);
        expect(all[`${release}-${source}`]!.Parameters, release).toEqual({ action: 'release', 'owner.$': OWNER(kind), source });
      }
      // The withheld-watermark path releases; it never commits.
      expect(ingest[`ExportWasComplete?-${source}`]!.Default).toBe(`ReleaseLock-${source}`);
    });
  });
});
