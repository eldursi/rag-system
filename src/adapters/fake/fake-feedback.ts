// Test double (ADR-0012) for FeedbackPort. `fail=true` forces the typed error.
import { ok, err, type Result } from '../../core/result/result.js';
import type { FeedbackError } from '../../core/errors/errors.js';
import type { FeedbackEvent, FeedbackPort } from '../../modules/ports/feedback-port.js';

export class FakeFeedback implements FeedbackPort {
  readonly recorded: FeedbackEvent[] = [];
  constructor(private readonly fail = false) {}

  async record(event: FeedbackEvent): Promise<Result<void, FeedbackError>> {
    if (this.fail) return err({ kind: 'feedback/backend-unavailable', message: 'fake feedback outage' });
    this.recorded.push(event);
    return ok(undefined);
  }
}
