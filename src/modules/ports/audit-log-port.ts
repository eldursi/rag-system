// AuditLogPort contract: records the coarse request audit data required by ADR-0009 while
// keeping the concrete sink (CloudWatch or another immutable store) outside core/modules.
import type { Tier, TraceEvent } from '../../core/entities/entities.js';
import type { AppError, AuditLogError, RetrievalError } from '../../core/errors/errors.js';
import type { Result } from '../../core/result/result.js';

export type QueryAuditOutcome = 'answered' | 'refused' | 'error';

export interface QueryAuditEvent {
  readonly timestamp: string;
  readonly sourceIp?: string;
  readonly queryText: string;
  readonly tier: Tier;
  readonly outcome: QueryAuditOutcome;
  readonly status: number;
  readonly errorKind?: AppError['kind'];
  readonly idempotencyKey: string;
  readonly trace?: readonly TraceEvent[];
  // Records an exact-tier fail-soft: the request was answered from deterministic exact evidence
  // after the supplementary Retrieve failed. Captured so degradation is visible for tuning and
  // incident response, never silently swallowed (ADR-0009; Codex review Findings 2 & 3).
  readonly degraded?: boolean;
  readonly degradationKind?: RetrievalError['kind'];
}

// External-boundary port (ADR-0009/0012): the production adapter writes to CloudWatch or
// another immutable audit sink. This is the MVP substitute for per-user audit.
export interface AuditLogPort {
  // Persists one /query audit event so the no-SSO MVP still has incident-response visibility.
  recordQuery(event: QueryAuditEvent): Promise<Result<void, AuditLogError>>;
}
