// CostGuardPort contract: hides the org-wide cost/circuit-breaker mechanism behind one
// domain call so the Router never knows about DynamoDB, Budgets, or SSM.
import type { Result } from '../../core/result/result.js';
import type { CostGuardError } from '../../core/errors/errors.js';

export type Authorization =
  | { readonly decision: 'allowed' }
  // `cause` lets the Router pick the right error kind (cost/over-cap vs cost/kill-switch) instead
  // of sniffing the reason string, so the audit log records WHY a call was blocked.
  | { readonly decision: 'blocked'; readonly reason: string; readonly cause: 'cap' | 'kill-switch' };

// External-boundary port (ADR-0012): DynamoDB adapter + fake. ONE domain method
// (ADR-0007/0012): an atomic check-and-increment against the org-wide daily agentic query-count
// cap (day-one default 10 per UTC day). NOT reserve/reconcile - that two-method shape was vestigial once
// per-call cost stopped varying (flat on MANAGED). Each call is a fresh paid-attempt admission;
// client request keys remain correlation data, not a replay/deduplication mechanism.
export interface CostGuardPort {
  // Atomically authorizes and records one fresh agentic execution. A retry may represent work
  // already sent to the model, so it must obtain—and consume—another allowance (ADR-0007).
  authorizeAgenticCall(): Promise<Result<Authorization, CostGuardError>>;
}
