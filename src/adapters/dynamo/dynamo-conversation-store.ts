// DynamoConversationStore: the production ConversationStorePort adapter. 1 item per session, read
// and written by key only (the query Lambda has no Query or Scan): pk `sessionId` (S), no sort key.
// Attributes: `turns` (the latest turns, oldest first, empty-answer turns included), `lastTurn` and
// the TTL `ttl`, set 24 hours after every write, so a session expires 24 hours after its last turn.
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, type ConversationStoreError } from '../../core/errors/errors.js';
import type { ConversationStorePort, RecordedTurn } from '../../modules/ports/conversation-store-port.js';
import type { AwsSendClient } from '../aws-send-client.js';
import { epochSeconds } from './time.js';

const TTL_SECONDS = 24 * 60 * 60;

export interface DynamoConversationStoreConfig {
  readonly tableName: string;
  readonly nowEpochSeconds?: () => number;
}

export class DynamoConversationStore implements ConversationStorePort {
  private readonly nowSec: () => number;
  constructor(
    private readonly client: AwsSendClient,
    private readonly config: DynamoConversationStoreConfig,
  ) {
    this.nowSec = config.nowEpochSeconds ?? epochSeconds;
  }

  // A strong read: an eventually consistent read could miss the last turn, and the next save would
  // then write a window without it under a reused turn number.
  async recent(sessionId: string): Promise<Result<readonly RecordedTurn[], ConversationStoreError>> {
    try {
      const out = (await this.client.send(
        new GetCommand({ TableName: this.config.tableName, Key: { sessionId }, ConsistentRead: true }),
      )) as { Item?: Record<string, unknown> };
      // TTL deletion is lazy (usually within a few days); until then the session continues. The
      // owner accepted that, so a read does not check the TTL.
      if (!out.Item) return ok([]);
      const raw = out.Item.turns;
      const turns = Array.isArray(raw) ? raw.map(toTurn) : [undefined];
      if (turns.some((t) => t === undefined)) return err({ kind: 'conversation/backend-unavailable', message: 'malformed conversation item' });
      return ok(turns as RecordedTurn[]);
    } catch (e) {
      return err({ kind: 'conversation/backend-unavailable', message: errorMessage(e) });
    }
  }

  async save(sessionId: string, turns: readonly RecordedTurn[]): Promise<Result<void, ConversationStoreError>> {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.config.tableName,
          Item: { sessionId, turns, lastTurn: turns.at(-1)?.turnNumber ?? 0, ttl: this.nowSec() + TTL_SECONDS },
        }),
      );
      return ok(undefined);
    } catch (e) {
      return err({ kind: 'conversation/backend-unavailable', message: errorMessage(e) });
    }
  }
}

function toTurn(value: unknown): RecordedTurn | undefined {
  const { turnNumber, question, answer, createdAt } = (value ?? {}) as Record<string, unknown>;
  if (!Number.isInteger(turnNumber) || typeof question !== 'string' || typeof answer !== 'string' || typeof createdAt !== 'string') return undefined;
  return { turnNumber: turnNumber as number, question, answer, createdAt };
}
