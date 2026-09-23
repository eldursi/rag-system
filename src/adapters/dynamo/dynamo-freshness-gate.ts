// DynamoFreshnessGate: fail-closed admission for source currency and urgent withdrawals.
// A source watermark is written only by the owning sync branch AFTER the exact data-source job
// completes. The query path reads it before either Exact Match or generated retrieval, so stale
// evidence cannot bypass the withdrawal control through the cheap lane.
import { BatchGetCommand } from '@aws-sdk/lib-dynamodb';
import { err, ok, type Result } from '../../core/result/result.js';
import { errorMessage, type FreshnessError } from '../../core/errors/errors.js';
import type { FreshnessAdmission, FreshnessGatePort } from '../../modules/ports/freshness-gate-port.js';
import type { AwsSendClient } from '../aws-send-client.js';

export type DocClient = AwsSendClient;

export interface DynamoFreshnessGateConfig {
  readonly tableName: string;
  // Source names are CDK-derived from the enabled exporter branches, never request input.
  readonly requiredSources: readonly string[];
  readonly partitionKeyName?: string;
  readonly maxFreshnessSeconds?: number;
  readonly now?: () => number;
}

interface FreshnessItem {
  readonly pk?: unknown;
  readonly engaged?: unknown;
  readonly reason?: unknown;
  readonly snapshotCapturedAt?: unknown;
  readonly indexedAt?: unknown;
  readonly jobId?: unknown;
  readonly [attribute: string]: unknown;
}

const DEFAULT_MAX_FRESHNESS_SECONDS = 28 * 60 * 60;

export class DynamoFreshnessGate implements FreshnessGatePort {
  private readonly pk: string;
  private readonly maxAgeMs: number;
  private readonly now: () => number;
  private readonly sources: readonly string[];

  constructor(
    private readonly client: DocClient,
    private readonly config: DynamoFreshnessGateConfig,
  ) {
    this.pk = config.partitionKeyName ?? 'pk';
    const maxAge = config.maxFreshnessSeconds ?? DEFAULT_MAX_FRESHNESS_SECONDS;
    if (!Number.isInteger(maxAge) || maxAge <= 0) {
      throw new Error('maxFreshnessSeconds must be a positive integer');
    }
    this.maxAgeMs = maxAge * 1_000;
    this.now = config.now ?? Date.now;
    // A duplicate source in configuration must not create a duplicate BatchGet key.
    this.sources = [...new Set(config.requiredSources)];
  }

  async authorizeAnswering(): Promise<Result<FreshnessAdmission, FreshnessError>> {
    const keys = [{ [this.pk]: 'pause' }, ...this.sources.map((source) => ({ [this.pk]: `source#${source}` }))];
    try {
      const response = (await this.client.send(new BatchGetCommand({
        // A committed urgent pause must be visible to the request that follows it. BatchGet is
        // eventually consistent by default, which could otherwise admit an answer during a
        // withdrawal pause; use the control table's strongly consistent read mode instead.
        RequestItems: { [this.config.tableName]: { Keys: keys, ConsistentRead: true } },
      }))) as {
        Responses?: Record<string, FreshnessItem[]>;
        UnprocessedKeys?: Record<string, { Keys?: unknown[] }>;
      };
      if (response.UnprocessedKeys?.[this.config.tableName]?.Keys?.length) {
        return err({ kind: 'freshness/backend-unavailable', message: 'DynamoDB returned unprocessed freshness controls' });
      }
      const items = response.Responses?.[this.config.tableName] ?? [];
      const byKey = new Map<string, FreshnessItem>();
      for (const item of items) {
        const key = item[this.pk];
        if (typeof key === 'string') byKey.set(key, item);
      }

      const pause = byKey.get('pause');
      if (pause && typeof pause.engaged !== 'boolean') {
        return ok({
          decision: 'blocked',
          cause: 'stale-or-unknown',
          reason: 'urgent-pause control has an invalid state',
        });
      }
      if (pause?.engaged === true) {
        const reason = typeof pause.reason === 'string' && pause.reason.trim()
          ? pause.reason
          : 'urgent withdrawal is being verified';
        return ok({ decision: 'blocked', cause: 'paused', reason: `answering is paused: ${reason}` });
      }

      const now = this.now();
      for (const source of this.sources) {
        const item = byKey.get(`source#${source}`);
        const capturedAt = typeof item?.snapshotCapturedAt === 'string'
          ? Date.parse(item.snapshotCapturedAt)
          : Number.NaN;
        const indexedAt = typeof item?.indexedAt === 'string' ? Date.parse(item.indexedAt) : Number.NaN;
        const hasJob = typeof item?.jobId === 'string' && item.jobId.trim().length > 0;
        // Invalid/future capture times are unverified state. The time used is exporter capture,
        // rather than the job completion timestamp, preventing a late-completing old snapshot
        // from presenting itself as fresh.
        if (
          !Number.isFinite(capturedAt) || !Number.isFinite(indexedAt) || !hasJob ||
          capturedAt > now || indexedAt > now || indexedAt < capturedAt || now - capturedAt > this.maxAgeMs
        ) {
          return ok({
            decision: 'blocked',
            cause: 'stale-or-unknown',
            reason: `source ${source} has no verified snapshot within the freshness window`,
          });
        }
      }
      return ok({ decision: 'available' });
    } catch (cause) {
      return err({ kind: 'freshness/backend-unavailable', message: errorMessage(cause) });
    }
  }
}
