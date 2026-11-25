// FeedbackPort contract: records a user's verdict on an answer behind an AWS-free boundary. The
// captured feedback (keyed to the answer's traceId) is short-lived raw material for the
// eval-harvesting loop - the Dynamo adapter expires it after one month. No auth in MVP (ADR-0019),
// so feedback is anonymous, tied to the answer's correlation id, not a user.
import type { Result } from '../../core/result/result.js';
import type { FeedbackError } from '../../core/errors/errors.js';

export type FeedbackVerdict = 'up' | 'down';

// The wire keys of the optional thumbs-down category (D-154). The UI maps each key to its label.
// Pinned to `contracts/query-response.contract.json` `feedbackCategories` by
// `tests/feedback-category-contract.test.ts`.
export const FEEDBACK_CATEGORIES = ['not-factually-correct', 'outdated', 'missing-source', 'other'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export interface FeedbackEvent {
  // The answer's correlation id (response v2 `traceId`) - links the verdict to the audited query.
  readonly traceId: string;
  readonly verdict: FeedbackVerdict;
  readonly category?: FeedbackCategory; // optional, thumbs-down only (validated by the handler)
  readonly comment?: string; // optional free text (bounded by the handler)
  readonly sourceIp?: string; // best-effort, for the same audit posture as /query (ADR-0019)
  readonly timestamp: string; // ISO 8601, set by the handler
}

export interface FeedbackPort {
  // Persists one feedback event. Unlike the /query answer path this is NOT latency-critical and is
  // never part of an answer, so a backend failure surfaces as a typed error the handler maps to a
  // 5xx - it does not affect any answer.
  record(event: FeedbackEvent): Promise<Result<void, FeedbackError>>;
}
