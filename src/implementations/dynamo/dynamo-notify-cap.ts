// DynamoNotifyCap: the production NotifyCap. 1 conditional UpdateItem per email on the day's
// counter item `pk = notify-cap#<UTC date>`, in the system state table, not in FeedbackTable:
// FeedbackTable keys are traceIds that any caller of the public /feedback route chooses, so a
// caller could overwrite a counter item there and reset the cap. Cost-table keys are written only
// by our code (`count#<date>`, `spend-stop`), and every reader gets its item by exact key.
//
// The condition lets the count reach dailyMax + 1 exactly once: that step is the first refusal and
// gets the closing line. After it, the condition fails, and that is "capped", not an error.
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, errorName, type FeedbackNotifyError } from '../../core/errors/errors.js';
import type { CapStep, NotifyCap } from '../../modules/interfaces/feedback-notify.js';
import type { AwsSendClient } from '../aws-send-client.js';
import { SECONDS_PER_DAY, epochSeconds } from './time.js';
import { NOTIFY_CAP_KEY_PREFIX } from '../../../contracts/runtime-constants.js';

const TTL_SECONDS = 2 * SECONDS_PER_DAY;

export interface DynamoNotifyCapConfig {
  readonly tableName: string;
  readonly nowEpochSeconds?: () => number;
}

export class DynamoNotifyCap implements NotifyCap {
  private readonly nowSec: () => number;

  constructor(private readonly client: AwsSendClient, private readonly config: DynamoNotifyCapConfig) {
    this.nowSec = config.nowEpochSeconds ?? epochSeconds;
  }

  async take(day: string, dailyMax: number): Promise<Result<CapStep, FeedbackNotifyError>> {
    try {
      const out = (await this.client.send(new UpdateCommand({
        TableName: this.config.tableName,
        Key: { pk: `${NOTIFY_CAP_KEY_PREFIX}${day}` },
        UpdateExpression: 'ADD #c :one SET #ttl = :ttl',
        ConditionExpression: 'attribute_not_exists(#c) OR #c <= :max',
        ExpressionAttributeNames: { '#c': 'count', '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':one': 1, ':max': dailyMax, ':ttl': this.nowSec() + TTL_SECONDS },
        ReturnValues: 'UPDATED_NEW',
      }))) as { Attributes?: { count?: unknown } } | undefined;
      const count = out?.Attributes?.count;
      if (typeof count !== 'number') {
        return err({ kind: 'notify/backend-unavailable', message: 'counter update returned no count' });
      }
      return ok({ count });
    } catch (e) {
      if (errorName(e) === 'ConditionalCheckFailedException') return ok({ capped: true });
      return err({ kind: 'notify/backend-unavailable', message: errorMessage(e) });
    }
  }
}
