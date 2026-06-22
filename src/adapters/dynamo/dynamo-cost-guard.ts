// DynamoCostGuard: the production CostGuardPort adapter. Enforces the org-wide daily query-count
// cap + kill-switch (ADR-0005/0007) as ONE atomic DynamoDB transaction — no per-team logic, no
// per-call cost reserve/reconcile (the cap is a flat count because MANAGED pricing is flat).
//
// GATE NOTE: built ahead of the bake-off gate on user instruction; de-risked via the verified
// shipped SDK (@aws-sdk/lib-dynamodb 3.1073.0 TransactWrite), mock-tested, zero live calls
// (ADR-0013). The real cap NUMBER is set by the bake-off; the table is provisioned by the CDK
// construct (ticket #6). Live integration is pending console access.
//
// The transaction has three items, so authorize+record is atomic and race-free:
//   1. ConditionCheck the kill-switch item is not engaged   -> fail => blocked (kill-switch)
//   2. Put an idempotency item (attribute_not_exists)       -> fail => retry => allowed (already counted)
//   3. Update today's counter ADD 1, condition count < cap  -> fail => blocked (over cap)
// DynamoDB reports which item's condition failed via CancellationReasons (same order), so we map
// the outcome precisely. Invariants: #1 (eu-west-1 client), #2 (AWS types here), #4 (no throwing).
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import type { CostGuardError } from '../../core/errors/errors.js';
import type { Authorization, CostGuardPort } from '../../modules/ports/cost-guard-port.js';

export interface DocClient {
  send(command: unknown): Promise<unknown>;
}

export interface DynamoCostGuardConfig {
  readonly tableName: string;
  // The org-wide daily cap. Required (no silent default): a cost control must be set explicitly.
  // The real number is the bake-off's (ADR-0007 ~2,000/day).
  readonly dailyCap: number;
  readonly partitionKeyName?: string; // default 'pk'
  readonly killSwitchKey?: string; // default 'killswitch'
  readonly counterTtlDays?: number; // daily-counter item TTL; default 2 days
  // Idempotency-item TTL. SHORT on purpose (default 15 min): the key only needs to dedupe genuine
  // retries (seconds–minutes), and a long window would let a reused key skip counting and bypass
  // the cap (Codex H1). Residual within-window reuse is bounded by ADR-0009's accepted no-per-user
  // -throttling MVP risk + the kill-switch/Budgets backstops; eliminating it = per-client throttling
  // (explicitly deferred by ADR-0009).
  readonly idempotencyTtlSeconds?: number;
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
  private readonly idemTtlSeconds: number;
  private readonly today: () => string;
  private readonly nowSec: () => number;

  constructor(
    private readonly client: DocClient,
    private readonly config: DynamoCostGuardConfig,
  ) {
    this.pk = config.partitionKeyName ?? 'pk';
    this.killKey = config.killSwitchKey ?? 'killswitch';
    this.counterTtlDays = config.counterTtlDays ?? 2;
    this.idemTtlSeconds = config.idempotencyTtlSeconds ?? 900; // 15 min
    this.today = config.today ?? (() => new Date().toISOString().slice(0, 10));
    this.nowSec = config.nowEpochSeconds ?? (() => Math.floor(Date.now() / 1000));
  }

  async authorizeAgenticCall(idempotencyKey: string): Promise<Result<Authorization, CostGuardError>> {
    // A non-positive cap means "allow nothing" — block before any write so the missing-counter
    // branch can't slip the first call through (Codex H2).
    if (this.config.dailyCap <= 0) {
      return ok({ decision: 'blocked', reason: 'org-wide daily cap reached', cause: 'cap' });
    }
    const day = this.today();
    const now = this.nowSec();
    const idemTtl = now + this.idemTtlSeconds;
    const counterTtl = now + this.counterTtlDays * 86_400;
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
            // 2) idempotency: a retry of the same key must not double-count (Put fails if it exists).
            {
              Put: {
                TableName: this.config.tableName,
                Item: { [this.pk]: `idem#${idempotencyKey}`, ttl: idemTtl },
                ConditionExpression: `attribute_not_exists(${this.pk})`,
              },
            },
            // 3) org-wide daily counter: ADD 1 only while still under the cap.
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
  private classify(e: unknown): Result<Authorization, CostGuardError> {
    const error = e as { name?: string; CancellationReasons?: CancellationReason[]; message?: string };
    if (error.name === 'TransactionCanceledException' && error.CancellationReasons) {
      const [kill, idem, counter] = error.CancellationReasons;
      if (kill?.Code === 'ConditionalCheckFailed') {
        return ok({ decision: 'blocked', reason: 'kill-switch engaged', cause: 'kill-switch' });
      }
      if (idem?.Code === 'ConditionalCheckFailed') {
        return ok({ decision: 'allowed' }); // idempotent retry: this key was already counted
      }
      if (counter?.Code === 'ConditionalCheckFailed') {
        return ok({ decision: 'blocked', reason: 'org-wide daily cap reached', cause: 'cap' });
      }
    }
    const message = error.message ?? String(e);
    return err({ kind: 'cost/backend-unavailable', message });
  }
}
