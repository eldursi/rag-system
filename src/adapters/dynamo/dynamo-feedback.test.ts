// DynamoFeedback tests against a mock client (zero AWS calls): the one-month TTL on raw feedback
// (D-26), the retention check at construction, and the typed write-failure error.
import { describe, expect, it } from 'vitest';
import { DynamoFeedback, type DocClient } from './dynamo-feedback.js';

function client(): DocClient & { inputs: any[] } {
  const inputs: any[] = [];
  return { inputs, async send(command: any) { inputs.push(command.input); return {}; } };
}

describe('DynamoFeedback (mock client, no AWS calls)', () => {
  it('sets a 30-day TTL when recording raw feedback', async () => {
    const doc = client();
    const feedback = new DynamoFeedback(doc, {
      tableName: 'feedback',
      nowEpochSeconds: () => 1_000_000,
    });

    const result = await feedback.record({
      traceId: 'trace-1', verdict: 'down', comment: 'stale answer', timestamp: '2026-09-23T12:00:00Z',
    });

    expect(result).toEqual({ ok: true, value: undefined });
    expect(doc.inputs[0].Item).toMatchObject({
      pk: 'trace-1', verdict: 'down', ttl: 1_000_000 + 30 * 86_400,
    });
  });

  it('stores the category beside the comment, and omits it when there is none', async () => {
    const doc = client();
    const feedback = new DynamoFeedback(doc, { tableName: 'feedback' });

    await feedback.record({
      traceId: 'trace-1', verdict: 'down', category: 'outdated', comment: 'old version', timestamp: '2026-09-23T12:00:00Z',
    });
    await feedback.record({ traceId: 'trace-2', verdict: 'down', timestamp: '2026-09-23T12:00:00Z' });

    expect(doc.inputs[0].Item).toMatchObject({ category: 'outdated', comment: 'old version' });
    expect(doc.inputs[1].Item).not.toHaveProperty('category');
  });

  it('rejects an invalid retention configuration at construction', () => {
    expect(() => new DynamoFeedback(client(), { tableName: 'feedback', retentionDays: 0 })).toThrow(/retentionDays/);
  });

  it('maps a DynamoDB write failure to a typed feedback error', async () => {
    const unavailable: DocClient = { async send() { throw new Error('DynamoDB unavailable'); } };
    const result = await new DynamoFeedback(unavailable, { tableName: 'feedback' }).record({
      traceId: 'trace-1', verdict: 'up', timestamp: '2026-09-23T12:00:00Z',
    });
    expect(result).toEqual({ ok: false, error: { kind: 'feedback/backend-unavailable', message: 'DynamoDB unavailable' } });
  });
});
