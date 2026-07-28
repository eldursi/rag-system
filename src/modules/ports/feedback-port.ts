// FeedbackPort contract: records a user's verdict on an answer behind an AWS-free boundary. The
// captured feedback (keyed to the answer's traceId) is the raw material for the eval-harvesting
// loop - harvesting down-voted answers into the golden regression set (ADR-0002 "harvested CI
// regression gate"). No auth in MVP (ADR-0009), so feedback is anonymous, tied to the answer's
// correlation id, not a user.
import type { Result } from '../../core/result/result.js';
import type { FeedbackError } from '../../core/errors/errors.js';

export type FeedbackVerdict = 'up' | 'down';

export interface FeedbackEvent {
  // The answer's correlation id (response v2 `traceId`) - links the verdict to the audited query.
  readonly traceId: string;
  readonly verdict: FeedbackVerdict;
  readonly comment?: string; // optional free text (bounded by the handler)
  readonly sourceIp?: string; // best-effort, for the same audit posture as /query (ADR-0009)
  readonly timestamp: string; // ISO 8601, set by the handler
}

export interface FeedbackPort {
  // Persists one feedback event. Unlike the /query answer path this is NOT latency-critical and is
  // never part of an answer, so a backend failure surfaces as a typed error the handler maps to a
  // 5xx - it does not affect any answer.
  record(event: FeedbackEvent): Promise<Result<void, FeedbackError>>;
}
