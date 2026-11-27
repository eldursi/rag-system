// DynamoCostGuard: the production CostGuardPort adapter. The org-wide daily question cap and the
// kill switch (ADR-0007, AGENTS.md rule 6), in 2 calls with no transaction:
//   1. GetItem the kill-switch item, strongly consistent       -> engaged => blocked (kill-switch)
//   2. UpdateItem today's counter ADD 1, condition count < cap  -> fails   => blocked (over cap)
// Concurrent conditional updates on one item serialize, so the cap stays exact. The 1 round trip
// between the read and the update is an accepted gap (D-138).
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, errorName, type CostGuardError } from '../../core/errors/errors.js';
import type { Authorization, CostGuardPort } from '../../modules/ports/cost-guard-port.js';
import type { AwsSendClient } from '../aws-send-client.js';
import { SECONDS_PER_DAY, epochSeconds } from './time.js';

// The kill-switch item's key in the cost table. The circuit breaker writes this item and
// CostControlConstruct imports this constant.
export const KILL_SWITCH_KEY = 'killswitch';
const COUNTER_TTL_DAYS = 2;
// The counter update is not idempotent: the write client makes 1 SDK attempt, and this code
// retries only a throttled request, which DynamoDB rejected before it wrote. A 500 or a timeout
// may have written ("When you receive a status code 500 on a write operation, the operation may
// have succeeded or failed"), so it is never retried.
const MAX_THROTTLE_RETRIES = 2;
// Full jitter: wait random(0,1) x BASE x 2^retry, that is up to 50 ms, then up to 100 ms.
const THROTTLE_BACKOFF_BASE_MS = 50;
// The DynamoDB throttling error names (HTTP 400, "OK to retry? Yes").
const THROTTLING_ERRORS = new Set(['ThrottlingException', 'ProvisionedThroughputExceededException', 'RequestLimitExceeded']);

export interface DynamoCostGuardConfig {
  readonly tableName: string;
  // Required, with no default here: a cost control must be set explicitly.
  readonly dailyCap: number;
  // Injected for deterministic tests; default to the real clock, Math.random and setTimeout.
  readonly today?: () => string; // 'YYYY-MM-DD', UTC
  readonly nowEpochSeconds?: () => number;
  readonly random?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export class DynamoCostGuard implements CostGuardPort {
  private readonly today: () => string;
  private readonly nowSec: () => number;
  private readonly random: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  // `client` sends the counter update (1 SDK attempt). `readClient` sends the kill-switch read
  // (3 SDK attempts in production, `makeDynamoReadClient`); it defaults to `client`.
  constructor(
    private readonly client: AwsSendClient,
    private readonly config: DynamoCostGuardConfig,
    private readonly readClient: AwsSendClient = client,
  ) {
    this.today = config.today ?? (() => new Date().toISOString().slice(0, 10));
    this.nowSec = config.nowEpochSeconds ?? epochSeconds;
    this.random = config.random ?? Math.random;
    this.sleep = config.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async authorizeAnswer(): Promise<Result<Authorization, CostGuardError>> {
    // A non-positive cap allows nothing. Block before any call, so the missing-counter branch
    // cannot let the first call through.
    if (this.config.dailyCap <= 0) {
      return ok({ decision: 'blocked', reason: 'org-wide daily cap reached', cause: 'cap' });
    }
    const killSwitch = await this.readKillSwitch();
    if (!killSwitch.ok) return killSwitch;
    if (killSwitch.value === 'engaged') {
      return ok({ decision: 'blocked', reason: 'kill-switch engaged', cause: 'kill-switch' });
    }
    return this.countOne();
  }

  // The switch is off only when `engaged` is absent or exactly false. Any other value cannot prove
  // it is off, so the guard fails closed.
  private async readKillSwitch(): Promise<Result<'engaged' | 'off', CostGuardError>> {
    try {
      const out = (await this.readClient.send(
        new GetCommand({ TableName: this.config.tableName, Key: { pk: KILL_SWITCH_KEY }, ConsistentRead: true }),
      )) as { Item?: Record<string, unknown> } | undefined;
      const engaged = out?.Item?.engaged;
      return ok(engaged === undefined || engaged === false ? 'off' : 'engaged');
    } catch (e) {
      return err({ kind: 'cost/backend-unavailable', message: errorMessage(e) });
    }
  }

  // ADD 1 only while still under the cap. There is no idempotency item: every run counts.
  private async countOne(): Promise<Result<Authorization, CostGuardError>> {
    const command = new UpdateCommand({
      TableName: this.config.tableName,
      Key: { pk: `count#${this.today()}` },
      UpdateExpression: 'ADD #c :one SET #ttl = :ttl',
      ConditionExpression: 'attribute_not_exists(#c) OR #c < :cap',
      ExpressionAttributeNames: { '#c': 'count', '#ttl': 'ttl' },
      ExpressionAttributeValues: {
        ':one': 1,
        ':cap': this.config.dailyCap,
        ':ttl': this.nowSec() + COUNTER_TTL_DAYS * SECONDS_PER_DAY,
      },
    });
    for (let retry = 0; ; retry += 1) {
      try {
        await this.client.send(command);
        return ok({ decision: 'allowed' });
      } catch (e) {
        const name = errorName(e);
        if (name === 'ConditionalCheckFailedException') {
          return ok({ decision: 'blocked', reason: 'org-wide daily cap reached', cause: 'cap' });
        }
        if (!THROTTLING_ERRORS.has(name) || retry >= MAX_THROTTLE_RETRIES) {
          return err({ kind: 'cost/backend-unavailable', message: errorMessage(e) });
        }
        await this.sleep(Math.floor(this.random() * THROTTLE_BACKOFF_BASE_MS * 2 ** retry));
      }
    }
  }
}
