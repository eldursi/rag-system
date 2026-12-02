// Architecture test (D-70): the engine (ingestion/common/lock.py) is the only writer of `lock#<source>` and
// `source#<source>`. IngestSource commits only after a COMPLETE job with zero failed documents and a
// complete export, and releases on every path where no job can be running (ADR-0022). ExportAll adds the
// hold, and removes it when the export failed or was interrupted: a usable export hands it to IngestSource.
// The assertions read the synthesized state graph, so a second, laxer path to the commit fails here.
import { describe, it, expect } from 'vitest';
import { synthIngestion } from '../support/synth.js';

type State = Record<string, unknown> & {
  Type: string;
  Next?: string;
  Default?: string;
  Resource?: string;
  Choices?: Record<string, unknown>[];
  Catch?: { Next: string }[];
  Parameters?: Record<string, unknown>;
  Branches?: { States: Record<string, State> }[];
  ItemProcessor?: { States: Record<string, State> };
};

const template = synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' });

// The states of 1 machine, Parallel branches flattened in. Each CloudFormation token becomes its own
// JSON text (quotes swapped), so 2 states that name the same function compare equal.
function states(machine: 'ExportAll' | 'IngestSource'): Record<string, State> {
  const found = Object.entries(template.findResources('AWS::StepFunctions::StateMachine')).filter(([id]) => id.startsWith(machine));
  expect(found.length).toBe(1);
  const parts = (found[0]![1].Properties.DefinitionString as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
  const text = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p).replace(/"/g, "'"))).join('');
  const flat = (all: Record<string, State>): Record<string, State> =>
    Object.assign({}, all, ...Object.values(all).flatMap((s) => [...(s.Branches ?? []), ...(s.ItemProcessor ? [s.ItemProcessor] : [])].map((b) => flat(b.States))));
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

describe('architecture: common.lock is the only writer of the source record (D-70, ADR-0022)', () => {
  const ingest = states('IngestSource');
  const exportAll = states('ExportAll');

  it('neither machine has a DynamoDB task: the exporters and sync_ingest write through common.lock', () => {
    for (const all of [ingest, exportAll]) {
      expect(Object.entries(all).filter(([, s]) => (s.Resource ?? '').includes(':dynamodb:')).map(([n]) => n)).toEqual([]);
    }
  });

  // The commit decision (COMPLETE, 0 failed documents, complete export) is inside sync_ingest `finish`
  // (ingestion/tests/test_sync_ingest.py). The machine reaches Finish only after the job ended.
  it('FinaliseIngestion runs only after GetJob read an ended job', () => {
    expect(into(ingest, 'FinaliseIngestion')).toEqual(['JobEnded?.Choices[0]']);
    expect(into(ingest, 'JobEnded?')).toEqual(['GetJob.Next']);
  });

  it('IngestSource releases nothing itself: an unknown outcome holds the lock (D-134)', () => {
    const steps = Object.entries(ingest).filter(([, s]) => (s.Parameters as { action?: string } | undefined)?.action);
    expect(steps.map(([, s]) => (s.Parameters as { action: string }).action).sort()).toEqual(['finaliseIngestion', 'prepareIngestion', 'startOrResumeIngestion']);
    expect(ingest.GetJob!.Catch?.at(-1)?.Next).toBe('Notify');
    expect(ingest.Notify!.Next).toBe('Failed');
  });

  it('ExportAll releases only on the error path; summarise settles the other outcomes', () => {
    const releases = Object.entries(exportAll).filter(([, s]) => JSON.stringify(s.Parameters ?? {}).includes("'release'") || (s.Parameters as { Payload?: { action?: string } } | undefined)?.Payload?.action === 'release');
    expect(releases.map(([n]) => n)).toEqual(['ReleaseOnError']);
    expect((exportAll.ReleaseOnError!.Parameters as { Payload: Record<string, unknown> }).Payload).toEqual({ action: 'release', 'owner.$': OWNER('export'), 'source.$': '$.name' });
    // The request carries the owner that took the lock.
    const body = (exportAll.SendIngestionRequest!.Parameters as { MessageBody: Record<string, unknown> }).MessageBody;
    expect(body['owner.$']).toBe(OWNER('export'));
  });
});
