// DynamoFeedback: the production FeedbackPort adapter. One item per answer (pk = the answer's
// traceId; a changed verdict overwrites). Each item gets a 30-day TTL, the same retention as the
// audit and operational logs, so harvesters must copy approved cases before expiry. TTL deletion
// is asynchronous: an item can outlive the window.
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, type FeedbackError } from '../../core/errors/errors.js';
import type { FeedbackEvent, FeedbackPort } from '../../modules/ports/feedback-port.js';
import type { AwsSendClient } from '../aws-send-client.js';
import { SECONDS_PER_DAY, epochSeconds } from './time.js';

const RETENTION_SECONDS = 30 * SECONDS_PER_DAY;

export interface DynamoFeedbackConfig {
  readonly tableName: string;
  readonly nowEpochSeconds?: () => number;
}

export class DynamoFeedback implements FeedbackPort {
  private readonly nowSec: () => number;
  constructor(
    private readonly client: AwsSendClient,
    private readonly config: DynamoFeedbackConfig,
  ) {
    this.nowSec = config.nowEpochSeconds ?? epochSeconds;
  }

  async record(event: FeedbackEvent): Promise<Result<void, FeedbackError>> {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.config.tableName,
          Item: {
            pk: event.traceId,
            verdict: event.verdict,
            timestamp: event.timestamp,
            ttl: this.nowSec() + RETENTION_SECONDS,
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
