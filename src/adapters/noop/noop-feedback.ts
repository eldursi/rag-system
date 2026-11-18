// NoopFeedback: the production default when no feedback store is configured (FEEDBACK_TABLE_NAME
// unset - e.g. the legacy RagStack, which has no /feedback route). Accepts and discards, so the app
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
