// DynamoFeedback: the production FeedbackPort adapter over a DynamoDB table. One item per answer
// (pk = the answer's traceId, last-write-wins if a user changes their verdict); down-votes are
// scanned later to harvest hard cases into the eval golden set (ADR-0002).
//
// Invariants: #1 (eu-west-1 client, client.ts), #2 (AWS types confined here), #4 (no throwing
// across the boundary - failures become a typed FeedbackError in a Result).
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, type FeedbackError } from '../../core/errors/errors.js';
import type { FeedbackEvent, FeedbackPort } from '../../modules/ports/feedback-port.js';
import type { AwsSendClient } from '../aws-send-client.js';

export type DocClient = AwsSendClient;

export interface DynamoFeedbackConfig {
  readonly tableName: string;
  readonly partitionKeyName?: string; // default 'pk' (stores the traceId)
}

export class DynamoFeedback implements FeedbackPort {
  private readonly pk: string;
  constructor(
    private readonly client: DocClient,
    private readonly config: DynamoFeedbackConfig,
  ) {
    this.pk = config.partitionKeyName ?? 'pk';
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
