// CostGuardPort: hides the org-wide cap and kill switch behind one domain call, so the Router
// knows nothing about DynamoDB.
import type { Result } from '../../core/result/result.js';
import type { CostGuardError } from '../../core/errors/errors.js';

export type Authorization =
  | { readonly decision: 'allowed' }
  // `cause` lets the Router pick the error kind (cost/over-cap or cost/kill-switch) without
  // reading the reason string.
  | { readonly decision: 'blocked'; readonly reason: string; readonly cause: 'cap' | 'kill-switch' };

// One method (ADR-0007): an atomic check-and-increment against the org-wide daily question cap.
// The cap is a query count, not a cost estimate (AGENTS.md rule 6). Client request keys are
// correlation data only, never a replay or deduplication mechanism.
export interface CostGuardPort {
  // Authorizes and counts one answer. A retry may stand for work already sent to the model, so it
  // takes another allowance.
  authorizeAnswer(): Promise<Result<Authorization, CostGuardError>>;
}
