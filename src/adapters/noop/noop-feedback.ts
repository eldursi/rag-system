// NoopFeedback: the production default when no feedback store is configured (FEEDBACK_TABLE_NAME
// unset). RagRetrievalStack always sets it; the legacy RagStack, which had no /feedback route, was
// deleted (D-109). The no-op stays for a QueryApiConstruct built without a feedback table (the
// contract marks the variable optional, D-104). Accepts and discards, so the app
// composes without a table and the query Lambda never fails at cold start over a feature it doesn't
// expose. NOT a test double - a real (empty) production adapter, so it lives outside `fake/`
// (ADR-0012 separates fakes from production adapters).
import { ok, type Result } from '../../core/result/result.js';
import type { FeedbackError } from '../../core/errors/errors.js';
import type { FeedbackEvent, FeedbackPort } from '../../modules/ports/feedback-port.js';

export class NoopFeedback implements FeedbackPort {
  async record(_event: FeedbackEvent): Promise<Result<void, FeedbackError>> {
    return ok(undefined);
  }
}
