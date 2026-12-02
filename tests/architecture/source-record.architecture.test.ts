// Architecture test (D-70, ticket 01): `source#<source>` has 1 writer, ingestion/common/lock.py (through
// sync_ingest). `lock#<source>` has 2: ExportSource takes and releases the export lock natively, with the
// conditions of contracts/source-record.contract.json; lock.py takes it over and commits or releases it for
// IngestSource. IngestSource commits only after a COMPLETE job with zero failed documents and a complete
// export (ADR-0022). A usable export hands its lock to IngestSource.
// The assertions read the synthesized state graph, so a second, laxer path to the commit fails here.
import { describe, it, expect } from 'vitest';
import { synthIngestion } from '../support/synth.js';
import sourceRecord from '../../contracts/source-record.contract.json' with { type: 'json' };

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
function states(machine: 'ExportSource' | 'IngestSource'): Record<string, State> {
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

describe('architecture: the writers of the source record (D-70, ADR-0022, ticket 01)', () => {
  const ingest = states('IngestSource');
  const exportSource = states('ExportSource');

  it('IngestSource writes only its own lock (renew, release), on the owner condition; ExportSource has only the lock writes, with the contract conditions', () => {
    const dynamo = (all: Record<string, State>) => Object.entries(all).filter(([, s]) => (s.Resource ?? '').includes(':dynamodb:'));
    expect(dynamo(ingest).map(([n]) => n).sort()).toEqual(['ReleaseFailedJob', 'ReleaseIncomplete', 'ReleaseRefusedStart', 'RenewLock']);
    for (const [name, st] of dynamo(ingest)) {
      const args = (st.Parameters ?? st.Arguments) as { ConditionExpression: string; ExpressionAttributeValues: unknown };
      expect(args.ConditionExpression, name).toBe('lockOwner = :me');
      expect(JSON.stringify(args.ExpressionAttributeValues), name).toContain('ingest#');
    }
    const writes = Object.fromEntries(dynamo(exportSource).map(([n, s]) => [n, s]));
    expect(Object.keys(writes).sort()).toEqual(['AddLock', 'MarkDraining', 'ReleaseAfterError', 'ReleaseInterrupted']);
    expect(writes.MarkDraining!.Resource).toBe('arn:aws:states:::dynamodb:updateItem');
    expect((writes.MarkDraining!.Parameters as { ConditionExpression: string }).ConditionExpression).toBe(sourceRecord.lock.conditions.release);
    expect(writes.AddLock!.Resource).toBe('arn:aws:states:::dynamodb:putItem');
    expect((writes.AddLock!.Arguments as { ConditionExpression: string }).ConditionExpression).toBe(sourceRecord.lock.conditions.acquire);
    for (const name of ['ReleaseAfterError', 'ReleaseInterrupted']) {
      expect(writes[name]!.Resource).toBe('arn:aws:states:::dynamodb:deleteItem');
      expect((writes[name]!.Parameters as { ConditionExpression: string }).ConditionExpression).toBe(sourceRecord.lock.conditions.release);
      expect((writes[name]!.Parameters as { ExpressionAttributeValues: unknown }).ExpressionAttributeValues).toEqual({ ':me': { 'S.$': OWNER('export') } });
    }
    expect(JSON.stringify(exportSource)).not.toContain('source#');
  });

  // The commit decision (COMPLETE, 0 failed documents, complete export) is native Choices before CommitIngestion.
  it('CommitIngestion runs only after GetJob read a COMPLETE job with 0 failed documents of a complete export', () => {
    expect(into(ingest, 'CommitIngestion')).toEqual(['CompleteExport?.Choices[0]']);
    expect(into(ingest, 'CompleteExport?')).toEqual(['SuccessfulJob?.Choices[0]']);
    expect(into(ingest, 'SuccessfulJob?')).toEqual(['JobEnded?.Choices[0]']);
    expect(into(ingest, 'JobEnded?')).toEqual(['GetJob.Next']);
  });

  it('IngestSource has 2 Lambda steps; an unknown job outcome holds the lock (D-134)', () => {
    // Every Lambda step sends the run (`step` in ingest-source-construct.ts).
    const steps = Object.entries(ingest).filter(([, s]) => s.Type === 'Task' && 'run.$' in ((s.Parameters ?? {}) as object));
    expect(steps.map(([n]) => n).sort()).toEqual(['AcceptIngestionRequest', 'CommitIngestion']);
    expect(ingest.GetJob!.Catch?.at(-1)?.Next).toBe('Notify');
    expect(ingest.Notify!.Next).toBe('Failed');
  });

  it('ExportSource releases only after an error or an interrupted export; a usable export keeps the lock for IngestSource', () => {
    expect(into(exportSource, 'ReleaseInterrupted')).toEqual(['Usable?.Choices[1]']);
    expect(into(exportSource, 'ReleaseAfterError').sort()).toEqual([
      'AddLock.Catch[1]', 'CompletionFailed.Next', 'DrainBeforeRelease.Next', 'SendIngestionRequest.Catch[0]',
    ]);
    expect(into(exportSource, 'MarkDraining').sort()).toEqual(['CleanupRemovedScopes.Catch[0]', 'ExportScopes.Catch[0]']);
    expect(into(exportSource, 'DrainBeforeRelease').sort()).toEqual(['MarkDraining.Catch[0]', 'MarkDraining.Next']);
    expect(exportSource.SendIngestionRequest!.Next).toBe('RequestSent');
    // The request carries the owner that took the lock.
    const body = (exportSource.SendIngestionRequest!.Parameters as { MessageBody: Record<string, unknown> }).MessageBody;
    expect(body['owner.$']).toBe(OWNER('export'));
  });
});
