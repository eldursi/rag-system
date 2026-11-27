// DynamoFreshnessGate: the operator pause (a fail-closed hard stop) and the index age (D-75).
// A source watermark is written only by the shared ingestion engine AFTER the exact data-source job
// completes (D-70). The query path reads it before every answer lane. Only the pause blocks; a
// stale, unknown or unreadable watermark answers and reports itself in `index`.
import { BatchGetCommand } from '@aws-sdk/lib-dynamodb';
import { err, ok, type Result } from '../../core/result/result.js';
import { errorMessage, type FreshnessError } from '../../core/errors/errors.js';
import type { FreshnessAdmission, FreshnessGatePort, IndexStatus } from '../../modules/ports/freshness-gate-port.js';
import type { AwsSendClient } from '../aws-send-client.js';

export type DocClient = AwsSendClient;

// The operator pause item's key in the control table. scripts/freshness-control.ts writes it.
export const PAUSE_KEY = 'pause';

export interface DynamoFreshnessGateConfig {
  readonly tableName: string;
  // Source names are CDK-derived from the enabled exporter branches, never request input.
  readonly requiredSources: readonly string[];
  readonly partitionKeyName?: string;
  // An index older than this many hours is reported stale (CDK context `indexWarnAfterHours`).
  readonly indexWarnAfterHours: number;
  readonly now?: () => number;
}

interface FreshnessItem {
  readonly pk?: unknown;
  readonly engaged?: unknown;
  readonly reason?: unknown;
  readonly snapshotCapturedAt?: unknown;
  readonly indexedAt?: unknown;
  readonly jobId?: unknown;
  readonly partial?: unknown;
  readonly [attribute: string]: unknown;
}

export class DynamoFreshnessGate implements FreshnessGatePort {
  private readonly pk: string;
  private readonly warnAfterMs: number;
  private readonly now: () => number;
  private readonly sources: readonly string[];

  constructor(
    private readonly client: DocClient,
    private readonly config: DynamoFreshnessGateConfig,
  ) {
    this.pk = config.partitionKeyName ?? 'pk';
    if (!Number.isInteger(config.indexWarnAfterHours) || config.indexWarnAfterHours <= 0) {
      throw new Error('indexWarnAfterHours must be a positive integer');
    }
    this.warnAfterMs = config.indexWarnAfterHours * 60 * 60 * 1_000;
    this.now = config.now ?? Date.now;
    // A duplicate source in configuration must not create a duplicate BatchGet key.
    this.sources = [...new Set(config.requiredSources)];
  }

  async authorizeAnswering(): Promise<Result<FreshnessAdmission, FreshnessError>> {
    const keys = [{ [this.pk]: PAUSE_KEY }, ...this.sources.map((source) => ({ [this.pk]: `source#${source}` }))];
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

      const index = this.indexStatus(byKey);
      // The pause is a fixed hard stop (owner decision): an invalid pause record cannot prove the
      // pause is off, so it blocks too.
      const pause = byKey.get(PAUSE_KEY);
      if (pause && typeof pause.engaged !== 'boolean') {
        return ok({ decision: 'blocked', index, reason: 'urgent-pause control has an invalid state' });
      }
      if (pause?.engaged === true) {
        const reason = typeof pause.reason === 'string' && pause.reason.trim()
          ? pause.reason
          : 'urgent withdrawal is being verified';
        return ok({ decision: 'blocked', index, reason: `answering is paused: ${reason}` });
      }
      return ok({ decision: 'available', index });
    } catch (cause) {
      return err({ kind: 'freshness/backend-unavailable', message: errorMessage(cause) });
    }
  }

  // The oldest verified capture across the configured sources. A missing, invalid or future
  // watermark makes the age unknown (null), and unknown reads as stale. The age is measured from
  // exporter capture rather than job completion, so a late-completing old snapshot cannot present
  // itself as current.
  private indexStatus(byKey: ReadonlyMap<string, FreshnessItem>): IndexStatus {
    const now = this.now();
    let oldest: number | null = null;
    let unknown = false;
    let partial = false;
    for (const source of this.sources) {
      const item = byKey.get(`source#${source}`);
      if (item?.partial === true) partial = true;
      const capturedAt = typeof item?.snapshotCapturedAt === 'string' ? Date.parse(item.snapshotCapturedAt) : Number.NaN;
      const indexedAt = typeof item?.indexedAt === 'string' ? Date.parse(item.indexedAt) : Number.NaN;
      const hasJob = typeof item?.jobId === 'string' && item.jobId.trim().length > 0;
      if (
        !Number.isFinite(capturedAt) || !Number.isFinite(indexedAt) || !hasJob ||
        capturedAt > now || indexedAt > now || indexedAt < capturedAt
      ) {
        unknown = true;
      } else if (oldest === null || capturedAt < oldest) {
        oldest = capturedAt;
      }
    }
    // No configured source also leaves `oldest` null: an index with no known age reads as stale.
    if (unknown || oldest === null) return { updatedAt: null, stale: true, partial };
    return { updatedAt: new Date(oldest).toISOString(), stale: now - oldest > this.warnAfterMs, partial };
  }
}
