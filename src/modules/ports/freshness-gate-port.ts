// FreshnessGatePort is the single admission control for evidence currency and urgent withdrawal.
// It is checked before BOTH Exact Match and generated retrieval, so no answering lane can bypass
// an unknown/stale source or an operator pause. Concrete DynamoDB state stays in adapters.
import type { FreshnessError } from '../../core/errors/errors.js';
import type { Result } from '../../core/result/result.js';

export interface FreshnessAdmission {
  readonly decision: 'available' | 'blocked';
  // Never infer a safety control's class from display text. The serving layer maps this stable
  // cause to a user-facing unavailable response while operators retain the explanatory reason.
  readonly cause?: 'paused' | 'stale-or-unknown';
  readonly reason?: string;
}

export interface FreshnessGatePort {
  authorizeAnswering(): Promise<Result<FreshnessAdmission, FreshnessError>>;
}
