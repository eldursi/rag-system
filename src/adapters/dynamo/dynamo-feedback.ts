// DynamoFeedback: the production FeedbackPort adapter over a DynamoDB table. One item per answer
// (pk = the answer's traceId, last-write-wins if a user changes their verdict); each item receives
// a one-month DynamoDB TTL, so harvesters must copy only approved derived cases before expiry.
//
// AGENTS.md rules: 1 (eu-west-1 client, client.ts), 3 (AWS types confined here), 4 (no throwing
// across the boundary - failures become a typed FeedbackError in a Result).
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, type FeedbackError } from '../../core/errors/errors.js';
import type { FeedbackEvent, FeedbackPort } from '../../modules/ports/feedback-port.js';
import type { AwsSendClient } from '../aws-send-client.js';

export type DocClient = AwsSendClient;

const SECONDS_PER_DAY = 86_400;

export interface DynamoFeedbackConfig {
  readonly tableName: string;
  readonly partitionKeyName?: string; // default 'pk' (stores the traceId)
  // Raw feedback shares the one-month retention policy with audit and operational logs (D-26).
  // DynamoDB TTL is asynchronous, so this marks the item eligible for deletion after the window.
  readonly retentionDays?: number;
  readonly nowEpochSeconds?: () => number;
}

export class DynamoFeedback implements FeedbackPort {
  private readonly pk: string;
  private readonly retentionSeconds: number;
  private readonly nowSec: () => number;
  constructor(
    private readonly client: DocClient,
    private readonly config: DynamoFeedbackConfig,
  ) {
    this.pk = config.partitionKeyName ?? 'pk';
    const retentionDays = config.retentionDays ?? 30;
    if (!Number.isInteger(retentionDays) || retentionDays <= 0) {
      throw new Error('retentionDays must be a positive integer');
    }
    this.retentionSeconds = retentionDays * SECONDS_PER_DAY;
    this.nowSec = config.nowEpochSeconds ?? (() => Math.floor(Date.now() / 1_000));
  }

  async record(event: FeedbackEvent): Promise<Result<void, FeedbackError>> {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.config.tableName,
          Item: {
            [this.pk]: event.traceId,
            verdict: event.verdict,
            timestamp: event.timestamp,
            ttl: this.nowSec() + this.retentionSeconds,
            ...(event.category ? { category: event.category } : {}),
            ...(event.comment ? { comment: event.comment } : {}),
            ...(event.sourceIp ? { sourceIp: event.sourceIp } : {}),
          },
        }),
      );
      return ok(undefined);
    } catch (e) {
      return err({ kind: 'feedback/backend-unavailable', message: errorMessage(e) });
    }
  }
}
