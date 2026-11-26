// DynamoNotifyCap against a mock client (zero AWS calls): 1 conditional UpdateItem on the day's
// counter in the cost table; a condition failure is "capped", not an exception (ticket 71).
import { describe, expect, it } from 'vitest';
import { DynamoNotifyCap } from './dynamo-notify-cap.js';
import type { AwsSendClient } from '../aws-send-client.js';

function client(reply: () => unknown): AwsSendClient & { inputs: any[] } {
  const inputs: any[] = [];
  return { inputs, async send(command: any) { inputs.push(command.input); return reply(); } };
}

describe('DynamoNotifyCap (mock client, no AWS calls)', () => {
  it('sends 1 conditional ADD on pk = notify-cap#<day> with a 2-day ttl, and returns the new count', async () => {
    const doc = client(() => ({ Attributes: { count: 3 } }));
    const cap = new DynamoNotifyCap(doc, { tableName: 'cost', nowEpochSeconds: () => 1_000 });

    expect(await cap.take('2026-11-26', 25)).toEqual({ ok: true, value: { count: 3 } });
    expect(doc.inputs).toHaveLength(1);
    expect(doc.inputs[0]).toMatchObject({
      TableName: 'cost',
      Key: { pk: 'notify-cap#2026-11-26' },
      UpdateExpression: 'ADD #c :one SET #ttl = :ttl',
      ConditionExpression: 'attribute_not_exists(#c) OR #c <= :max',
      ExpressionAttributeValues: { ':one': 1, ':max': 25, ':ttl': 1_000 + 2 * 86_400 },
      ReturnValues: 'UPDATED_NEW',
    });
  });

  it('maps a condition failure to capped, not an error', async () => {
    const doc = client(() => { throw Object.assign(new Error('The conditional request failed'), { name: 'ConditionalCheckFailedException' }); });
    expect(await new DynamoNotifyCap(doc, { tableName: 'cost' }).take('2026-11-26', 25))
      .toEqual({ ok: true, value: { capped: true } });
  });

  it('maps any other failure to a typed error', async () => {
    const doc = client(() => { throw Object.assign(new Error('throttled'), { name: 'ThrottlingException' }); });
    expect(await new DynamoNotifyCap(doc, { tableName: 'cost' }).take('2026-11-26', 25))
      .toEqual({ ok: false, error: { kind: 'notify/backend-unavailable', message: 'throttled' } });
  });
});
