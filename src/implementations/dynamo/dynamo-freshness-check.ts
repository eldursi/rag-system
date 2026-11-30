// DynamoFreshnessCheck: the Content pause (a hard stop: the request is refused when it cannot be proven off) and the index age. The
// ingestion engine writes a last complete sync only after that source's data-source job completes.
// Only the pause blocks; a stale, unknown or unreadable last complete sync answers and reports itself in
// `index`.
import { BatchGetCommand } from '@aws-sdk/lib-dynamodb';
import { err, ok, type Result } from '../../core/result/result.js';
import { errorMessage, type FreshnessError } from '../../core/errors/errors.js';
import type { FreshnessAdmission, FreshnessCheck, IndexStatus } from '../../modules/interfaces/freshness-check.js';
import type { AwsSendClient } from '../aws-send-client.js';

// The Content pause item's key in the control table. scripts/content-pause.ts writes it.
export const CONTENT_PAUSE_KEY = 'content-pause';

export interface DynamoFreshnessCheckConfig {
  readonly tableName: string;
  // Source names are CDK-derived from the enabled exporter branches, never request input.
  readonly requiredSources: readonly string[];
  // An index older than this many hours is reported stale (CDK context `indexWarnAfterHours`).
  readonly indexWarnAfterHours: number;
  readonly now?: () => number;
}

type FreshnessItem = Readonly<Record<string, unknown>>;

export class DynamoFreshnessCheck implements FreshnessCheck {
  private readonly warnAfterMs: number;
  private readonly now: () => number;
  private readonly sources: readonly string[];

  constructor(
    private readonly client: AwsSendClient,
    private readonly config: DynamoFreshnessCheckConfig,
  ) {
    if (!Number.isInteger(config.indexWarnAfterHours) || config.indexWarnAfterHours <= 0) {
      throw new Error('indexWarnAfterHours must be a positive integer');
    }
    this.warnAfterMs = config.indexWarnAfterHours * 60 * 60 * 1_000;
    this.now = config.now ?? Date.now;
    // A duplicate source in configuration must not create a duplicate BatchGet key.
    this.sources = [...new Set(config.requiredSources)];
  }

  async authorizeAnswering(): Promise<Result<FreshnessAdmission, FreshnessError>> {
    const keys = [{ pk: CONTENT_PAUSE_KEY }, ...this.sources.map((source) => ({ pk: `source#${source}` }))];
    try {
      const response = (await this.client.send(new BatchGetCommand({
        // Strongly consistent: a committed pause must be visible to the very next request.
        RequestItems: { [this.config.tableName]: { Keys: keys, ConsistentRead: true } },
      }))) as {
        Responses?: Record<string, FreshnessItem[]>;
        UnprocessedKeys?: Record<string, { Keys?: unknown[] }>;
      };
      if (response.UnprocessedKeys?.[this.config.tableName]?.Keys?.length) {
        return err({ kind: 'freshness/backend-unavailable', message: 'DynamoDB returned unprocessed freshness items' });
      }
      const items = response.Responses?.[this.config.tableName] ?? [];
      const byKey = new Map<string, FreshnessItem>();
      for (const item of items) {
        const key = item.pk;
        if (typeof key === 'string') byKey.set(key, item);
      }

      const index = this.indexStatus(byKey);
      // An invalid pause record cannot prove the pause is off, so it blocks too.
      const pause = byKey.get(CONTENT_PAUSE_KEY);
      if (pause && typeof pause.engaged !== 'boolean') {
        return ok({ decision: 'blocked', index, reason: 'Content pause item has an invalid state' });
      }
      if (pause?.engaged === true) {
        const reason = typeof pause.reason === 'string' && pause.reason.trim()
          ? pause.reason
          : 'a page is being removed';
        return ok({ decision: 'blocked', index, reason: `answering is paused: ${reason}` });
      }
      return ok({ decision: 'available', index });
    } catch (cause) {
      return err({ kind: 'freshness/backend-unavailable', message: errorMessage(cause) });
    }
  }

  // The oldest capture time across the configured sources. A missing, invalid or future last complete sync
  // makes the age unknown (null), and unknown reads as stale. The age counts from exporter capture,
  // not job completion, so an old snapshot that completes late cannot present itself as current.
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
