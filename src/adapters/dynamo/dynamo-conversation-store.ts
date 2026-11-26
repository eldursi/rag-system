// DynamoConversationStore: the production ConversationStorePort adapter (D-180). 1 item per session,
// read and written by key only (D-164: the query Lambda has no Query or Scan): pk `sessionId` (S), no
// sort key. Attributes: `turns` (the window of the latest turns, oldest first, empty-answer turns
// included), `lastTurn` (the last turn number) and the DynamoDB TTL `ttl`, set 24 hours after every
// write, so a session expires 24 hours after its last turn. TTL deletion is asynchronous, so an
// expired item can still be read for a while.
//
// AGENTS.md rules: 1 (eu-west-1 client, client.ts), 3 (AWS types confined here), 4 (no throwing
// across the boundary - failures become a typed ConversationStoreError in a Result).
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, type ConversationStoreError } from '../../core/errors/errors.js';
import type { ConversationStorePort, RecordedTurn } from '../../modules/ports/conversation-store-port.js';
import type { AwsSendClient } from '../aws-send-client.js';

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
    this.nowSec = config.nowEpochSeconds ?? (() => Math.floor(Date.now() / 1_000));
  }

  // A strong read: an eventually consistent read could miss the last turn, and the next save would
  // then write a window without it under a reused turn number.
  async recent(sessionId: string): Promise<Result<readonly RecordedTurn[], ConversationStoreError>> {
    try {
      const out = (await this.client.send(
        new GetCommand({ TableName: this.config.tableName, Key: { sessionId }, ConsistentRead: true }),
      )) as { Item?: Record<string, unknown> };
      // DynamoDB deletes an item after its TTL lazily, usually within a few days; until then the session
      // continues. Accepted by the owner (D-180): no TTL check on read.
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
