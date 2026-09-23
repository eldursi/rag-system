import { describe, expect, it } from 'vitest';
import { DynamoFreshnessGate, type DocClient } from './dynamo-freshness-gate.js';

const NOW = Date.parse('2026-09-23T12:00:00.000Z');
const CFG = {
  tableName: 'freshness',
  requiredSources: ['gitlab', 'confluence'],
  now: () => NOW,
};

function clientWith(items: Record<string, unknown>[]): DocClient & { inputs: unknown[] } {
  const inputs: unknown[] = [];
  return { inputs, async send(command: any) { inputs.push(command.input); return { Responses: { freshness: items } }; } };
}

function watermark(source: string, capturedAt = '2026-09-23T11:00:00.000Z'): Record<string, unknown> {
  return { pk: `source#${source}`, snapshotCapturedAt: capturedAt, indexedAt: '2026-09-23T11:30:00.000Z', jobId: 'job-1' };
}

describe('DynamoFreshnessGate (mock client, no AWS calls)', () => {
  it('opens only when every enabled source has a recent verified snapshot', async () => {
    const client = clientWith([watermark('gitlab'), watermark('confluence')]);
    const result = await new DynamoFreshnessGate(client, CFG).authorizeAnswering();

    expect(result).toEqual({ ok: true, value: { decision: 'available' } });
    expect(client.inputs).toHaveLength(1);
    expect((client.inputs[0] as any).RequestItems.freshness.Keys).toEqual([
      { pk: 'pause' }, { pk: 'source#gitlab' }, { pk: 'source#confluence' },
    ]);
    expect((client.inputs[0] as any).RequestItems.freshness.ConsistentRead).toBe(true);
  });

  it('blocks both answer paths through the Router when any configured source is missing', async () => {
    const result = await new DynamoFreshnessGate(clientWith([watermark('gitlab')]), CFG).authorizeAnswering();
    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ decision: 'blocked', cause: 'stale-or-unknown' }),
    });
  });

  it('measures freshness from snapshot capture time, not job completion time', async () => {
    const staleSnapshot = watermark('gitlab', '2026-09-22T07:59:59.000Z');
    const apparentlyRecentCompletion = { ...staleSnapshot, indexedAt: '2026-09-23T11:59:00.000Z' };
    const result = await new DynamoFreshnessGate(
      clientWith([apparentlyRecentCompletion, watermark('confluence')]), CFG,
    ).authorizeAnswering();

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ decision: 'blocked', cause: 'stale-or-unknown' }),
    });
  });

  it('blocks a latched urgent withdrawal even when every source is fresh', async () => {
    const result = await new DynamoFreshnessGate(clientWith([
      { pk: 'pause', engaged: true, reason: 'remove confidential runbook' },
      watermark('gitlab'), watermark('confluence'),
    ]), CFG).authorizeAnswering();
    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ decision: 'blocked', cause: 'paused' }),
    });
  });

  it('fails closed on malformed pause or incomplete watermark records', async () => {
    const malformedPause = await new DynamoFreshnessGate(clientWith([
      { pk: 'pause', engaged: 'true' }, watermark('gitlab'), watermark('confluence'),
    ]), CFG).authorizeAnswering();
    expect(malformedPause).toEqual({
      ok: true, value: expect.objectContaining({ decision: 'blocked', cause: 'stale-or-unknown' }),
    });

    const missingCompletionEvidence = await new DynamoFreshnessGate(clientWith([
      { pk: 'source#gitlab', snapshotCapturedAt: '2026-09-23T11:00:00.000Z' }, watermark('confluence'),
    ]), CFG).authorizeAnswering();
    expect(missingCompletionEvidence).toEqual({
      ok: true, value: expect.objectContaining({ decision: 'blocked', cause: 'stale-or-unknown' }),
    });
  });

  it('fails closed when DynamoDB cannot prove the controls', async () => {
    const client: DocClient = { async send() { throw new Error('DynamoDB unavailable'); } };
    const result = await new DynamoFreshnessGate(client, CFG).authorizeAnswering();
    expect(result).toEqual({ ok: false, error: { kind: 'freshness/backend-unavailable', message: 'DynamoDB unavailable' } });
  });

  it('accepts no source watermark only when no source is configured, while still reading pause', async () => {
    const client = clientWith([]);
    const result = await new DynamoFreshnessGate(client, { ...CFG, requiredSources: [] }).authorizeAnswering();
    expect(result).toEqual({ ok: true, value: { decision: 'available' } });
    expect((client.inputs[0] as any).RequestItems.freshness.Keys).toEqual([{ pk: 'pause' }]);
  });
});
