// FreshnessGatePort is the single admission control for the operator pause, and the one reader of
// the index age. It runs before every answer lane. Only the operator pause blocks (D-75): a stale,
// unknown or unreadable Source Watermark answers and reports itself in `index`. Concrete DynamoDB
// state stays in adapters.
import type { FreshnessError } from '../../core/errors/errors.js';
import type { Result } from '../../core/result/result.js';

// The `index` object on every /query response the pipeline produced. A runtime field list, so
// `contracts/query-response.contract.json` can pin it.
export const INDEX_STATUS_FIELDS = ['updatedAt', 'stale', 'partial'] as const;

export interface IndexStatus {
  // The oldest Source Watermark capture time across the configured sources (ISO 8601), or null
  // when any source has no readable watermark (never synced, or an invalid record).
  readonly updatedAt: string | null;
  // True when updatedAt is null or older than the configured threshold (`indexWarnAfterHours`).
  readonly stale: boolean;
  // True when any source recorded projects, spaces or documents it could not update.
  readonly partial: boolean;
}

export type FreshnessAdmission =
  | { readonly decision: 'available'; readonly index: IndexStatus }
  // The operator pause. `reason` is operator text: the audit record keeps it, the response does not.
  | { readonly decision: 'blocked'; readonly index: IndexStatus; readonly reason: string };

export interface FreshnessGatePort {
  authorizeAnswering(): Promise<Result<FreshnessAdmission, FreshnessError>>;
}
