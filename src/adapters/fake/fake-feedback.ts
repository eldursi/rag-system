// FakeFeedback: test double for FeedbackPort (ADR-0012). Records into an in-memory array so the
// feedback handler's success path is testable; construct with `fail=true` to exercise the 502 path.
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
