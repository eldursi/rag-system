// DynamoFreshnessCheck against a mock client: the Content pause blocks, a failed control read
// refuses the request, and a stale index answers with its age.
import { describe, expect, it } from 'vitest';
import { DynamoFreshnessCheck } from './dynamo-freshness-check.js';
import { failingClient, recordingClient } from '../test-support/clients.js';

const NOW = Date.parse('2026-09-23T12:00:00.000Z');
const CFG = {
  tableName: 'freshness',
  requiredSources: ['gitlab', 'confluence'],
  indexWarnAfterHours: 48,
  now: () => NOW,
};

const clientWith = (items: Record<string, unknown>[]) => recordingClient(() => ({ Responses: { freshness: items } }));

function lastCompleteSync(source: string, capturedAt = '2026-09-23T11:00:00.000Z'): Record<string, unknown> {
  return { pk: `source#${source}`, snapshotCapturedAt: capturedAt, indexedAt: '2026-09-23T11:30:00.000Z', jobId: 'job-1' };
}

async function admit(items: Record<string, unknown>[], cfg: Partial<typeof CFG> = {}) {
  return new DynamoFreshnessCheck(clientWith(items), { ...CFG, ...cfg }).authorizeAnswering();
}

// Only the Content pause blocks. Every other state answers and reports `index`.
describe('DynamoFreshnessCheck (mock client, no AWS calls)', () => {
  it('reads the pause and every source in one consistent read, and reports a current index', async () => {
    const client = clientWith([lastCompleteSync('gitlab'), lastCompleteSync('confluence')]);
    const result = await new DynamoFreshnessCheck(client, CFG).authorizeAnswering();

    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: '2026-09-23T11:00:00.000Z', stale: false, partial: false } },
    });
    expect(client.inputs).toHaveLength(1);
    expect((client.inputs[0] as any).RequestItems.freshness.Keys).toEqual([
      { pk: 'content-pause' }, { pk: 'source#gitlab' }, { pk: 'source#confluence' },
    ]);
    expect((client.inputs[0] as any).RequestItems.freshness.ConsistentRead).toBe(true);
  });

  it('reports the OLDEST source capture as the index age', async () => {
    const result = await admit([lastCompleteSync('gitlab', '2026-09-22T20:00:00.000Z'), lastCompleteSync('confluence')]);
    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: '2026-09-22T20:00:00.000Z', stale: false, partial: false } },
    });
  });

  it('answers from a last complete sync older than the threshold and marks it stale', async () => {
    // 48 hours and 1 second before NOW.
    const result = await admit([lastCompleteSync('gitlab', '2026-09-21T11:59:59.000Z'), lastCompleteSync('confluence')]);
    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: '2026-09-21T11:59:59.000Z', stale: true, partial: false } },
    });
  });

  it('measures the age from snapshot capture time, not job completion time', async () => {
    const oldSnapshot = { ...lastCompleteSync('gitlab', '2026-09-21T07:59:59.000Z'), indexedAt: '2026-09-23T11:59:00.000Z' };
    const result = await admit([oldSnapshot, lastCompleteSync('confluence')]);
    expect(result).toEqual({ ok: true, value: expect.objectContaining({ decision: 'available', index: expect.objectContaining({ stale: true }) }) });
  });

  it('answers when a source has never synced, with no index date and stale set', async () => {
    const result = await admit([lastCompleteSync('gitlab')]);
    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: null, stale: true, partial: false } },
    });
  });

  it('treats an unreadable last complete sync like a missing one: no date, stale, still answering', async () => {
    const result = await admit([
      { pk: 'source#gitlab', snapshotCapturedAt: '2026-09-23T11:00:00.000Z' }, lastCompleteSync('confluence'),
    ]);
    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: null, stale: true, partial: false } },
    });
  });

  it('marks the index partial when any source recorded content it could not update', async () => {
    const result = await admit([{ ...lastCompleteSync('gitlab'), partial: true }, lastCompleteSync('confluence')]);
    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: '2026-09-23T11:00:00.000Z', stale: false, partial: true } },
    });
  });

  it('blocks a latched urgent page removal even when every source is current, and still reports the index', async () => {
    const result = await admit([
      { pk: 'content-pause', engaged: true, reason: 'remove confidential runbook' },
      lastCompleteSync('gitlab'), lastCompleteSync('confluence'),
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

  it('refuses the request on a malformed pause record: the hard stop cannot be proven off', async () => {
    const result = await admit([{ pk: 'content-pause', engaged: 'true' }, lastCompleteSync('gitlab'), lastCompleteSync('confluence')]);
    expect(result).toEqual({ ok: true, value: expect.objectContaining({ decision: 'blocked' }) });
  });

  it('refuses the request when DynamoDB cannot prove the pause is off', async () => {
    const result = await new DynamoFreshnessCheck(failingClient(), CFG).authorizeAnswering();
    expect(result).toEqual({ ok: false, error: { kind: 'freshness/backend-unavailable', message: 'DynamoDB unavailable' } });
  });

  it('reads only the pause when no source is configured, and reports the index age as unknown', async () => {
    const client = clientWith([]);
    const result = await new DynamoFreshnessCheck(client, { ...CFG, requiredSources: [] }).authorizeAnswering();
    expect(result).toEqual({
      ok: true,
      value: { decision: 'available', index: { updatedAt: null, stale: true, partial: false } },
    });
    expect((client.inputs[0] as any).RequestItems.freshness.Keys).toEqual([{ pk: 'content-pause' }]);
  });

  it('refuses a threshold that is not a positive whole number of hours', () => {
    for (const indexWarnAfterHours of [0, -1, 1.5]) {
      expect(() => new DynamoFreshnessCheck(clientWith([]), { ...CFG, indexWarnAfterHours })).toThrow(/indexWarnAfterHours/);
    }
  });
});
