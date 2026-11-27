// DynamoCostGuard: the production CostGuardPort adapter. Enforces the org-wide daily query-count
// cap + kill-switch (ADR-0005/0007) - no per-team logic, no per-call cost reserve/reconcile: the
// cap is a query count, not a cost estimate (ADR-0007, AGENTS.md rule 6).
//
// 2 calls, no transaction (ADR-0007 amendment 2026-11-25, D-138):
//   1. GetItem the kill-switch item, strongly consistent    -> engaged => blocked (kill-switch)
//   2. UpdateItem today's counter ADD 1, condition count < cap -> fail => blocked (over cap)
// Concurrent conditional UpdateItem calls on one item serialize, so the cap stays exact. The gap
// between the read and the update is 1 round trip; the ADR amendment accepts it.
// AGENTS.md rules: 1 (eu-west-1 client), 3 (AWS types here), 4 (no throwing).
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, type CostGuardError } from '../../core/errors/errors.js';
import type { Authorization, CostGuardPort } from '../../modules/ports/cost-guard-port.js';
import type { AwsSendClient } from '../aws-send-client.js';

export type DocClient = AwsSendClient;

const SECONDS_PER_DAY = 86_400;
// The kill-switch item's key in the cost table. 1 home: the circuit breaker writes this item and
// CostControlConstruct imports it too (review #4).
export const KILL_SWITCH_KEY = 'killswitch';
// The counter update is not idempotent: the write client makes 1 SDK attempt, and this code
// retries only a throttled request, which DynamoDB rejected before it wrote. A 500 or a timeout
// may have written, so it is never retried (DynamoDB error handling: "When you receive a status
// code 500 on a write operation, the operation may have succeeded or failed").
const MAX_THROTTLE_RETRIES = 2;
// Full jitter: wait random(0,1) x BASE x 2^retry, that is up to 50 ms, then up to 100 ms (the
// DynamoDB error-handling page's example backoff).
const THROTTLE_BACKOFF_BASE_MS = 50;
// The DynamoDB throttling error names (Programming.Errors.html, HTTP 400, "OK to retry? Yes").
const THROTTLING_ERRORS = new Set(['ThrottlingException', 'ProvisionedThroughputExceededException', 'RequestLimitExceeded']);

export interface DynamoCostGuardConfig {
  readonly tableName: string;
  // The org-wide daily cap. Required (no silent default): a cost control must be set explicitly.
  // The real number is reconciled against measured usage/billing (ADR-0007; the default is 40, D-177).
  readonly dailyCap: number;
  readonly partitionKeyName?: string; // default 'pk'
  readonly killSwitchKey?: string; // default KILL_SWITCH_KEY
  readonly counterTtlDays?: number; // daily-counter item TTL; default 2 days
  // Injected for deterministic tests; default to the real clock, Math.random and setTimeout.
  readonly today?: () => string; // 'YYYY-MM-DD' (org-wide day bucket, UTC)
  readonly nowEpochSeconds?: () => number;
  readonly random?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export class DynamoCostGuard implements CostGuardPort {
  private readonly pk: string;
  private readonly killKey: string;
  private readonly counterTtlDays: number;
  private readonly today: () => string;
  private readonly nowSec: () => number;
  private readonly random: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  // `client` sends the counter update (1 SDK attempt). `readClient` sends the kill-switch read
  // (3 SDK attempts in production, `makeDynamoReadClient`); it defaults to `client`.
  constructor(
    private readonly client: DocClient,
    private readonly config: DynamoCostGuardConfig,
    private readonly readClient: DocClient = client,
  ) {
    this.pk = config.partitionKeyName ?? 'pk';
    this.killKey = config.killSwitchKey ?? KILL_SWITCH_KEY;
    this.counterTtlDays = config.counterTtlDays ?? 2;
    this.today = config.today ?? (() => new Date().toISOString().slice(0, 10));
    this.nowSec = config.nowEpochSeconds ?? (() => Math.floor(Date.now() / 1000));
    this.random = config.random ?? Math.random;
    this.sleep = config.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async authorizeAgenticCall(): Promise<Result<Authorization, CostGuardError>> {
    // A non-positive cap means "allow nothing" - block before any call so the missing-counter
    // branch can't slip the first call through.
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

  // The switch is off only when `engaged` is absent or exactly false (the old ConditionCheck rule).
  // Any other value cannot prove it is off, so the guard fails closed.
  private async readKillSwitch(): Promise<Result<'engaged' | 'off', CostGuardError>> {
    try {
      const out = (await this.readClient.send(
        new GetCommand({ TableName: this.config.tableName, Key: { [this.pk]: this.killKey }, ConsistentRead: true }),
      )) as { Item?: Record<string, unknown> } | undefined;
      const engaged = out?.Item?.engaged;
      return ok(engaged === undefined || engaged === false ? 'off' : 'engaged');
    } catch (e) {
      return err({ kind: 'cost/backend-unavailable', message: errorMessage(e) });
    }
  }

  // Org-wide daily counter: ADD 1 only while still under the cap. Every fresh execution writes this
  // item; there is deliberately no idempotency/replay item (ADR-0007 2026-09-22 amendment).
  private async countOne(): Promise<Result<Authorization, CostGuardError>> {
    const command = new UpdateCommand({
      TableName: this.config.tableName,
      Key: { [this.pk]: `count#${this.today()}` },
      UpdateExpression: 'ADD #c :one SET #ttl = :ttl',
      ConditionExpression: 'attribute_not_exists(#c) OR #c < :cap',
      ExpressionAttributeNames: { '#c': 'count', '#ttl': 'ttl' },
      ExpressionAttributeValues: {
        ':one': 1,
        ':cap': this.config.dailyCap,
        ':ttl': this.nowSec() + this.counterTtlDays * SECONDS_PER_DAY,
      },
    });
    for (let retry = 0; ; retry += 1) {
      try {
        await this.client.send(command);
        return ok({ decision: 'allowed' });
      } catch (e) {
        const name = (e as { name?: string }).name ?? '';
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
