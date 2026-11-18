// Fitness test file (author-owned, D-70 / ticket 49): the sync workflow writes no source record.
//
// The engine (ingestion/common/lease.py) is the only writer of `lock#<source>` and
// `source#<source>`. The workflow invokes it twice more per branch: CommitSource after a COMPLETE
// job with zero document failures and a complete export, and a release on every other path. These
// assertions read the synthesized state graph, so a second, laxer path to the commit fails here.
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
};

function states(): Record<string, State> {
  const app = new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } });
  const t = Template.fromStack(buildIngestionStack(app, false));
  const machines = Object.values(t.findResources('AWS::StepFunctions::StateMachine'));
  expect(machines.length).toBe(1);
  const parts = (machines[0].Properties.DefinitionString as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
  // Each CloudFormation token becomes its own JSON text (quotes swapped), so two states that name
  // the same function compare equal and states that name different ones do not.
  const text = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p).replace(/"/g, "'"))).join('');
  return (JSON.parse(text) as { States: Record<string, State> }).States;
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

describe('fitness: the engine is the only writer of the source record (D-70)', () => {
  const all = states();

  it('the workflow has no DynamoDB task at all', () => {
    const dynamo = Object.entries(all).filter(([, s]) => (s.Resource ?? '').includes(':dynamodb:'));
    expect(dynamo.map(([n]) => n)).toEqual([]);
  });

  for (const source of ['gitlab', 'confluence']) {
    it(`${source}: the commit runs only after a COMPLETE job with zero failures and a complete export`, () => {
      // Exactly one way in: the completeness gate's true arm.
      expect(into(all, `CommitSource-${source}`)).toEqual([`ExportComplete-${source}.Choices[0]`]);
      const gate = all[`ExportComplete-${source}`]!;
      expect(gate.Choices).toEqual([
        { Variable: `$.${source}Export.exportComplete`, BooleanEquals: true, Next: `CommitSource-${source}` },
      ]);

      // And exactly one way into the gate: COMPLETE, statistic present, zero document failures.
      expect(into(all, `ExportComplete-${source}`)).toEqual([`IngestionDone-${source}.Choices[0]`]);
      const failed = `$.${source}Status.Job.Statistics.NumberOfDocumentsFailed`;
      expect(all[`IngestionDone-${source}`]!.Choices![0]).toEqual({
        And: [
          { Variable: `$.${source}Status.Job.Status`, StringEquals: 'COMPLETE' },
          { Variable: failed, IsPresent: true },
          { Variable: failed, NumericEquals: 0 },
        ],
        Next: `ExportComplete-${source}`,
      });
    });

    it(`${source}: commit and release are engine invocations carrying this execution as owner`, () => {
      // payloadResponseOnly: the Resource is the function itself and the Parameters are the
      // payload. It is the same Lambda that ran the export: the engine.
      const engineFn = all[`Export-${source}`]!.Resource;
      expect(engineFn).toContain(source === 'gitlab' ? "'IngestionExportFn" : "'ConfluenceIngestionExportFn");
      const commit = all[`CommitSource-${source}`]!;
      expect(commit.Resource).toBe(engineFn);
      expect(commit.Parameters).toEqual({
        action: 'commit',
        'owner.$': '$$.Execution.Name',
        'export.$': `$.${source}Export`,
        'jobId.$': `$.${source}Job.JobId`,
      });
      // A refused commit (lease lost) alerts and fails, after the failure-path release.
      expect(commit.Catch?.map((c) => c.Next)).toEqual([`NotifyFailure-${source}`]);
      expect(all[`NotifyFailure-${source}`]!.Next).toBe(`ReleaseLockOnFailure-${source}`);

      for (const release of [`ReleaseLock-${source}`, `ReleaseLockOnFailure-${source}`]) {
        expect(all[release]!.Resource).toBe(engineFn);
        expect(all[release]!.Parameters).toEqual({ action: 'release', 'owner.$': '$$.Execution.Name' });
      }
      // The withheld-watermark path releases; it never commits.
      expect(all[`NotifyIncomplete-${source}`]!.Next).toBe(`ReleaseLock-${source}`);
    });
  }
});
