// FakeAnswerability: test double for the AnswerabilityPort (ADR-0012). Pins the judge verdict so
// AnswerPolicy tests can exercise the answer path, the deterministic-refusal path (answerable=false),
// and the fail-open path (construct with `fail=true` to simulate a judge backend outage).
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
