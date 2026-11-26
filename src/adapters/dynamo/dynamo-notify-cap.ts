// DynamoNotifyCap: the production NotifyCapPort (ticket 71). 1 conditional UpdateItem per email on
// the day's counter item `pk = notify-cap#<UTC date>`, in the COST table, not in FeedbackTable:
// FeedbackTable keys are traceIds that any caller of the public /feedback route chooses (ADR-0019),
// so a caller could overwrite a counter item there and reset the cap. Cost-table keys are written
// only by our code (`count#<date>`, `killswitch`), and every reader gets its item by exact key.
//
// The condition lets the count reach dailyMax + 1 exactly once: that step is the first refusal and
// gets the closing line. After it, the condition fails, and that is "capped", not an error.
// AGENTS.md rules: 1 (eu-west-1 client), 3 (AWS types here), 4 (no throwing).
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, type FeedbackNotifyError } from '../../core/errors/errors.js';
import type { CapStep, NotifyCapPort } from '../../modules/ports/feedback-notify-port.js';
import type { AwsSendClient } from '../aws-send-client.js';

const SECONDS_PER_DAY = 86_400;
export const NOTIFY_CAP_KEY_PREFIX = 'notify-cap#';

export interface DynamoNotifyCapConfig {
  readonly tableName: string;
  readonly partitionKeyName?: string; // default 'pk'
  readonly ttlDays?: number; // default 2
  readonly nowEpochSeconds?: () => number;
}

export class DynamoNotifyCap implements NotifyCapPort {
  private readonly pk: string;
  private readonly ttlSeconds: number;
  private readonly nowSec: () => number;

  constructor(private readonly client: AwsSendClient, private readonly config: DynamoNotifyCapConfig) {
    this.pk = config.partitionKeyName ?? 'pk';
    this.ttlSeconds = (config.ttlDays ?? 2) * SECONDS_PER_DAY;
    this.nowSec = config.nowEpochSeconds ?? (() => Math.floor(Date.now() / 1_000));
  }

  async take(day: string, dailyMax: number): Promise<Result<CapStep, FeedbackNotifyError>> {
    try {
      const out = (await this.client.send(new UpdateCommand({
        TableName: this.config.tableName,
        Key: { [this.pk]: `${NOTIFY_CAP_KEY_PREFIX}${day}` },
        UpdateExpression: 'ADD #c :one SET #ttl = :ttl',
        ConditionExpression: 'attribute_not_exists(#c) OR #c <= :max',
        ExpressionAttributeNames: { '#c': 'count', '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':one': 1, ':max': dailyMax, ':ttl': this.nowSec() + this.ttlSeconds },
        ReturnValues: 'UPDATED_NEW',
      }))) as { Attributes?: { count?: unknown } } | undefined;
      const count = out?.Attributes?.count;
      if (typeof count !== 'number') {
        return err({ kind: 'notify/backend-unavailable', message: 'counter update returned no count' });
      }
      return ok({ count });
    } catch (e) {
      if ((e as { name?: string }).name === 'ConditionalCheckFailedException') return ok({ capped: true });
      return err({ kind: 'notify/backend-unavailable', message: errorMessage(e) });
    }
  }
}
