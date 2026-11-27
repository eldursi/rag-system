// Test double (ADR-0012): a pinned judge verdict. `fail=true` simulates a judge outage.
import { ok, err, type Result } from '../../core/result/result.js';
import type { TraceEvent } from '../../core/entities/entities.js';
import type { AnswerabilityError } from '../../core/errors/errors.js';
import type { AnswerabilityDecision, AnswerabilityPort } from '../../modules/ports/answerability-port.js';

export class FakeAnswerability implements AnswerabilityPort {
  constructor(
    private readonly answerable = true,
    private readonly trace: readonly TraceEvent[] = [],
    private readonly fail = false,
  ) {}

  async assess(_query: string, _answerText: string): Promise<Result<AnswerabilityDecision, AnswerabilityError>> {
    if (this.fail) return err({ kind: 'answerability/backend-unavailable', message: 'fake judge outage' });
    return ok({ answerable: this.answerable, trace: this.trace });
  }
}
