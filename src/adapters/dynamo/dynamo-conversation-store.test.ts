// DynamoConversationStore tests against a mock client (zero AWS calls), D-180: 1 item per session
// read by key only (D-164: no Query), the window written whole with a refreshed 24-hour TTL, and the
// typed errors.
import { describe, expect, it } from 'vitest';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { DynamoConversationStore } from './dynamo-conversation-store.js';
import type { AwsSendClient } from '../aws-send-client.js';
import type { RecordedTurn } from '../../modules/ports/conversation-store-port.js';

function client(item?: Record<string, unknown>): AwsSendClient & { commands: unknown[] } {
  const commands: unknown[] = [];
  return { commands, async send(command: unknown) { commands.push(command); return command instanceof GetCommand ? (item ? { Item: item } : {}) : {}; } };
}
const failing: AwsSendClient = { async send() { throw new Error('DynamoDB unavailable'); } };
const turn = (turnNumber: number, question: string, answer = `${question} answered`): RecordedTurn => ({ turnNumber, question, answer, createdAt: '2026-11-26T10:00:00Z' });
const WINDOW = [turn(3, 'third'), turn(4, 'fourth', ''), turn(5, 'fifth')];

describe('DynamoConversationStore (mock client, no AWS calls)', () => {
  it('saves the whole window in 1 item, with the last turn number and a TTL 24 hours after this write', async () => {
    const doc = client();
    const store = new DynamoConversationStore(doc, { tableName: 'conversations', nowEpochSeconds: () => 1_000_000 });
    const saved = await store.save('s-1', WINDOW);
    expect(saved).toEqual({ ok: true, value: undefined });
    const put = doc.commands[0] as PutCommand;
    expect(put).toBeInstanceOf(PutCommand);
    expect(put.input).toEqual({
      TableName: 'conversations',
      Item: { sessionId: 's-1', turns: WINDOW, lastTurn: 5, ttl: 1_000_000 + 86_400 },
    });
  });

  it('reads the window with 1 strongly consistent GetItem by key, oldest first, empty answers included', async () => {
    const doc = client({ sessionId: 's-1', turns: WINDOW, lastTurn: 5, ttl: 1_000_100 });
    const read = await new DynamoConversationStore(doc, { tableName: 'conversations', nowEpochSeconds: () => 1_000_000 }).recent('s-1');
    const get = doc.commands[0] as GetCommand;
    expect(get).toBeInstanceOf(GetCommand);
    expect(get.input).toEqual({ TableName: 'conversations', Key: { sessionId: 's-1' }, ConsistentRead: true });
    expect(read).toEqual({ ok: true, value: WINDOW });
  });

  it('returns an empty list for an unknown or expired session', async () => {
    const read = await new DynamoConversationStore(client(), { tableName: 'conversations' }).recent('gone');
    expect(read).toEqual({ ok: true, value: [] });
  });

  it('a malformed item is a typed error, not a partial history', async () => {
    const read = await new DynamoConversationStore(client({ sessionId: 's-1', turns: [{ turnNumber: 'x', question: 'q' }] }), { tableName: 'conversations' }).recent('s-1');
    expect(!read.ok && read.error.kind).toBe('conversation/backend-unavailable');
  });

  it('maps a failed read and a failed write to the typed conversation error', async () => {
    const store = new DynamoConversationStore(failing, { tableName: 'conversations' });
    const expected = { ok: false, error: { kind: 'conversation/backend-unavailable', message: 'DynamoDB unavailable' } };
    expect(await store.recent('s-1')).toEqual(expected);
    expect(await store.save('s-1', [turn(1, 'q')])).toEqual(expected);
  });
});
