// AuditLogPort contract: records the coarse request audit data required by ADR-0009 while
// keeping the concrete sink (CloudWatch or another immutable store) outside core/modules.
import type { Tier, TraceEvent } from '../../core/entities/entities.js';
import type { AppError, AuditLogError, RetrievalError } from '../../core/errors/errors.js';
import type { Result } from '../../core/result/result.js';

// 'rejected' = the request failed edge validation (bad JSON/body/missing idempotency key) before
// it reached the Router, so it has no Tier (Codex full-review M9 - ADR-0009 logs EVERY request).
export type QueryAuditOutcome = 'answered' | 'refused' | 'error' | 'rejected';

export interface QueryAuditEvent {
  readonly timestamp: string;
  readonly sourceIp?: string;
  readonly queryText: string;
  // Optional: a 'rejected' edge request never got classified, so it has no Tier.
  readonly tier?: Tier;
  readonly outcome: QueryAuditOutcome;
  readonly status: number;
  readonly errorKind?: AppError['kind'];
  // Free-text reason for a 'rejected' request (the edge validation kind isn't an AppError kind).
  readonly note?: string;
  // The internal failure detail withheld from the caller: the raw AWS SDK message, or the
  // operator's free-text pause reason. The response body carries only caller-safe copy, so this
  // is the ONLY place the actual cause survives - without it, sanitising the response would have
  // made real failures undiagnosable.
  readonly errorDetail?: string;
  readonly idempotencyKey: string;
  // Correlation id echoed to the caller in the response (response v2) so a reported answer can be
  // found in the audit trail. Absent on edge-rejected requests logged before the id is minted.
  readonly traceId?: string;
  readonly trace?: readonly TraceEvent[];
  // Records an exact-tier fail-soft: the request was answered from deterministic exact evidence
  // after the supplementary Retrieve failed. Captured so degradation is visible for tuning and
  // incident response, never silently swallowed (ADR-0009; Codex review Findings 2 & 3).
  readonly degraded?: boolean;
  readonly degradationKind?: RetrievalError['kind'];
  // The live Jira overlay soft-failed (Jira down) so the answer shipped without live enrichment
  // (ticket #13). Recorded so the fail-soft is visible for tuning/incident response.
  readonly liveDegraded?: boolean;
}

// External-boundary port (ADR-0009/0012): the production adapter writes to CloudWatch or
// another immutable audit sink. This is the MVP substitute for per-user audit.
export interface AuditLogPort {
  // Persists one /query audit event so the no-SSO MVP still has incident-response visibility.
  recordQuery(event: QueryAuditEvent): Promise<Result<void, AuditLogError>>;
}
