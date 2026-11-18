// DynamoCostGuard: the production CostGuardPort adapter. Enforces the org-wide daily query-count
// cap + kill-switch (ADR-0005/0007) as ONE atomic DynamoDB transaction - no per-team logic, no
// per-call cost reserve/reconcile: the cap is a query count, not a cost estimate (ADR-0007,
// AGENTS.md rule 6). The final daily cap number should still be reconciled after measured usage.
//
// The transaction has two items, so authorize+record is atomic and race-free:
//   1. ConditionCheck the kill-switch item is not engaged   -> fail => blocked (kill-switch)
//   2. Update today's counter ADD 1, condition count < cap  -> fail => blocked (over cap)
// DynamoDB reports which item's condition failed via CancellationReasons (same order), so we map
// the outcome precisely. AGENTS.md rules: 1 (eu-west-1 client), 3 (AWS types here), 4 (no throwing).
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, type CostGuardError } from '../../core/errors/errors.js';
import type { Authorization, CostGuardPort } from '../../modules/ports/cost-guard-port.js';
import type { AwsSendClient } from '../aws-send-client.js';

export type DocClient = AwsSendClient;

const SECONDS_PER_DAY = 86_400;
// A TransactionConflict cancellation wrote nothing, so a retry cannot double-count (review M1).
const MAX_TRANSACTION_ATTEMPTS = 3;

export interface DynamoCostGuardConfig {
  readonly tableName: string;
  // The org-wide daily cap. Required (no silent default): a cost control must be set explicitly.
  // The real number is reconciled against measured usage/billing (ADR-0007; day-one default is 10).
  readonly dailyCap: number;
  readonly partitionKeyName?: string; // default 'pk'
  readonly killSwitchKey?: string; // default 'killswitch'
  readonly counterTtlDays?: number; // daily-counter item TTL; default 2 days
  // Injected for deterministic tests; defaults to the real clock.
  readonly today?: () => string; // 'YYYY-MM-DD' (org-wide day bucket, UTC)
  readonly nowEpochSeconds?: () => number;
}

interface CancellationReason {
  Code?: string;
}

export class DynamoCostGuard implements CostGuardPort {
  private readonly pk: string;
  private readonly killKey: string;
  private readonly counterTtlDays: number;
  private readonly today: () => string;
  private readonly nowSec: () => number;

  constructor(
    private readonly client: DocClient,
    private readonly config: DynamoCostGuardConfig,
  ) {
    this.pk = config.partitionKeyName ?? 'pk';
    this.killKey = config.killSwitchKey ?? 'killswitch';
    this.counterTtlDays = config.counterTtlDays ?? 2;
    this.today = config.today ?? (() => new Date().toISOString().slice(0, 10));
    this.nowSec = config.nowEpochSeconds ?? (() => Math.floor(Date.now() / 1000));
  }

  async authorizeAgenticCall(): Promise<Result<Authorization, CostGuardError>> {
    // A non-positive cap means "allow nothing" - block before any write so the missing-counter
    // branch can't slip the first call through.
    if (this.config.dailyCap <= 0) {
      return ok({ decision: 'blocked', reason: 'org-wide daily cap reached', cause: 'cap' });
    }
    const day = this.today();
    const now = this.nowSec();
    const counterTtl = now + this.counterTtlDays * SECONDS_PER_DAY;
    for (let attempt = 1; ; attempt += 1) {
      const outcome = await this.transact(day, counterTtl);
      if (outcome !== 'conflict') return outcome;
      if (attempt >= MAX_TRANSACTION_ATTEMPTS) {
        return err({ kind: 'cost/backend-unavailable', message: 'transaction conflict persisted after retries' });
      }
    }
  }

  private async transact(
    day: string,
    counterTtl: number,
  ): Promise<Result<Authorization, CostGuardError> | 'conflict'> {
    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            // 1) kill-switch: blocks all calls when engaged=true (set via the /rag/kill-switch admin path).
            {
              ConditionCheck: {
                TableName: this.config.tableName,
                Key: { [this.pk]: this.killKey },
                ConditionExpression: 'attribute_not_exists(engaged) OR engaged = :false',
                ExpressionAttributeValues: { ':false': false },
              },
            },
            // 2) org-wide daily counter: ADD 1 only while still under the cap. Every fresh
            // execution writes this item; there is deliberately no idempotency/replay item.
            {
              Update: {
                TableName: this.config.tableName,
                Key: { [this.pk]: `count#${day}` },
                UpdateExpression: 'ADD #c :one SET #ttl = :ttl',
                ConditionExpression: 'attribute_not_exists(#c) OR #c < :cap',
                ExpressionAttributeNames: { '#c': 'count', '#ttl': 'ttl' },
                ExpressionAttributeValues: { ':one': 1, ':cap': this.config.dailyCap, ':ttl': counterTtl },
              },
            },
          ],
        }),
      );
      return ok({ decision: 'allowed' });
    } catch (e) {
      return this.classify(e);
    }
  }

  // Maps a TransactionCanceledException to the right decision via CancellationReasons (aligned to
  // the TransactItems order); anything else is a real backend failure.
  private classify(e: unknown): Result<Authorization, CostGuardError> | 'conflict' {
    const error = e as { name?: string; CancellationReasons?: CancellationReason[]; message?: string };
    if (error.name === 'TransactionCanceledException' && error.CancellationReasons) {
      const [kill, counter] = error.CancellationReasons;
      if (kill?.Code === 'ConditionalCheckFailed') {
        return ok({ decision: 'blocked', reason: 'kill-switch engaged', cause: 'kill-switch' });
      }
      if (counter?.Code === 'ConditionalCheckFailed') {
        return ok({ decision: 'blocked', reason: 'org-wide daily cap reached', cause: 'cap' });
      }
      if (error.CancellationReasons.some((reason) => reason.Code === 'TransactionConflict')) return 'conflict';
    }
    return err({ kind: 'cost/backend-unavailable', message: errorMessage(e) });
  }
}
