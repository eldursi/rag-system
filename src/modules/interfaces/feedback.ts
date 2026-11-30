// Feedback: a user's verdict on an answer, keyed to the answer's traceId. Short-lived raw
// material for eval harvesting. With no authentication (ADR-0019) it is tied to the answer, not a user.
import type { Result } from '../../core/result/result.js';
import type { FeedbackError } from '../../core/errors/errors.js';

export type FeedbackVerdict = 'up' | 'down';

// The wire keys of the optional thumbs-down category. The UI maps each key to its label.
// Pinned to `contracts/query-response.contract.json` `feedbackCategories` by
// `tests/architecture/query-response-contract.architecture.test.ts`.
export const FEEDBACK_CATEGORIES = ['not-factually-correct', 'outdated', 'missing-source', 'other'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export interface FeedbackEvent {
  // The answer's `traceId`: links the verdict to the audited query.
  readonly traceId: string;
  readonly verdict: FeedbackVerdict;
  readonly category?: FeedbackCategory; // optional, thumbs-down only (validated by the handler)
  readonly comment?: string; // optional free text (bounded by the handler)
  readonly sourceIp?: string; // best effort, as on /query (ADR-0019)
  readonly timestamp: string; // ISO 8601, set by the handler
}

export interface Feedback {
  // A backend failure is a typed error the handler maps to a 5xx; it never affects an answer.
  record(event: FeedbackEvent): Promise<Result<void, FeedbackError>>;
}
