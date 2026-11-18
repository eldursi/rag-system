// DynamoFreshnessGate tests against a mock client (zero AWS calls): the operator pause blocks, a
// failed control read fails closed, and a stale index answers with its age (D-75).
import { describe, expect, it } from 'vitest';
import { DynamoFreshnessGate, type DocClient } from './dynamo-freshness-gate.js';

const NOW = Date.parse('2026-09-23T12:00:00.000Z');
const CFG = {
  tableName: 'freshness',
  requiredSources: ['gitlab', 'confluence'],
  indexWarnAfterHours: 48,
  now: () => NOW,
};

function clientWith(items: Record<string, unknown>[]): DocClient & { inputs: unknown[] } {
  const inputs: unknown[] = [];
  return { inputs, async send(command: any) { inputs.push(command.input); return { Responses: { freshness: items } }; } };
}

function watermark(source: string, capturedAt = '2026-09-23T11:00:00.000Z'): Record<string, unknown> {
  return { pk: `source#${source}`, snapshotCapturedAt: capturedAt, indexedAt: '2026-09-23T11:30:00.000Z', jobId: 'job-1' };
}

async function admit(items: Record<string, unknown>[], cfg: Partial<typeof CFG> = {}) {
  return new DynamoFreshnessGate(clientWith(items), { ...CFG, ...cfg }).authorizeAnswering();
}

// D-75: only the operator pause blocks. Every other state answers and reports `index`.
describe('DynamoFreshnessGate (mock client, no AWS calls)', () => {
  it('reads the pause and every source in one consistent read, and reports a current index', async () => {
    const client = clientWith([watermark('gitlab'), watermark('confluence')]);
    const result = await new DynamoFreshnessGate(client, CFG).authorizeAnswering();

    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: '2026-09-23T11:00:00.000Z', stale: false, partial: false } },
    });
    expect(client.inputs).toHaveLength(1);
    expect((client.inputs[0] as any).RequestItems.freshness.Keys).toEqual([
      { pk: 'pause' }, { pk: 'source#gitlab' }, { pk: 'source#confluence' },
    ]);
    expect((client.inputs[0] as any).RequestItems.freshness.ConsistentRead).toBe(true);
  });

  it('reports the OLDEST source capture as the index age', async () => {
    const result = await admit([watermark('gitlab', '2026-09-22T20:00:00.000Z'), watermark('confluence')]);
    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: '2026-09-22T20:00:00.000Z', stale: false, partial: false } },
    });
  });

  it('answers from a watermark older than the threshold and marks it stale', async () => {
    // 48 hours and 1 second before NOW.
    const result = await admit([watermark('gitlab', '2026-09-21T11:59:59.000Z'), watermark('confluence')]);
    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: '2026-09-21T11:59:59.000Z', stale: true, partial: false } },
    });
  });

  it('measures the age from snapshot capture time, not job completion time', async () => {
    const oldSnapshot = { ...watermark('gitlab', '2026-09-21T07:59:59.000Z'), indexedAt: '2026-09-23T11:59:00.000Z' };
    const result = await admit([oldSnapshot, watermark('confluence')]);
    expect(result).toEqual({ ok: true, value: expect.objectContaining({ decision: 'available', index: expect.objectContaining({ stale: true }) }) });
  });

  it('answers when a source has never synced, with no index date and stale set', async () => {
    const result = await admit([watermark('gitlab')]);
    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: null, stale: true, partial: false } },
    });
  });

  it('treats an unreadable watermark like a missing one: no date, stale, still answering', async () => {
    const result = await admit([
      { pk: 'source#gitlab', snapshotCapturedAt: '2026-09-23T11:00:00.000Z' }, watermark('confluence'),
    ]);
    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: null, stale: true, partial: false } },
    });
  });

  it('marks the index partial when any source recorded content it could not update', async () => {
    const result = await admit([{ ...watermark('gitlab'), partial: true }, watermark('confluence')]);
    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: '2026-09-23T11:00:00.000Z', stale: false, partial: true } },
    });
  });

  it('blocks a latched urgent withdrawal even when every source is current, and still reports the index', async () => {
    const result = await admit([
      { pk: 'pause', engaged: true, reason: 'remove confidential runbook' },
      watermark('gitlab'), watermark('confluence'),
    ]);
    expect(result).toEqual({
      ok: true,
      value: {
        decision: 'blocked',
        reason: 'answering is paused: remove confidential runbook',
        index: { updatedAt: '2026-09-23T11:00:00.000Z', stale: false, partial: false },
      },
    });
  });

  it('fails closed on a malformed pause record: the hard stop cannot be proven off', async () => {
    const result = await admit([{ pk: 'pause', engaged: 'true' }, watermark('gitlab'), watermark('confluence')]);
    expect(result).toEqual({ ok: true, value: expect.objectContaining({ decision: 'blocked' }) });
  });

  it('fails closed when DynamoDB cannot prove the pause is off', async () => {
    const client: DocClient = { async send() { throw new Error('DynamoDB unavailable'); } };
    const result = await new DynamoFreshnessGate(client, CFG).authorizeAnswering();
    expect(result).toEqual({ ok: false, error: { kind: 'freshness/backend-unavailable', message: 'DynamoDB unavailable' } });
  });

  it('reads only the pause when no source is configured, and reports the index age as unknown', async () => {
    const client = clientWith([]);
    const result = await new DynamoFreshnessGate(client, { ...CFG, requiredSources: [] }).authorizeAnswering();
    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: null, stale: true, partial: false } },
    });
    expect((client.inputs[0] as any).RequestItems.freshness.Keys).toEqual([{ pk: 'pause' }]);
  });

  it('refuses a threshold that is not a positive whole number of hours', () => {
    for (const indexWarnAfterHours of [0, -1, 1.5]) {
      expect(() => new DynamoFreshnessGate(clientWith([]), { ...CFG, indexWarnAfterHours })).toThrow(/indexWarnAfterHours/);
    }
  });
});
