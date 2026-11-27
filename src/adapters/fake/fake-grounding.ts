// Test double (ADR-0012): a pinned grounding decision. `grounded=false` exercises the refusal path.
import { ok, type Result } from '../../core/result/result.js';
import type { TraceEvent } from '../../core/entities/entities.js';
import type { GroundingError } from '../../core/errors/errors.js';
import type { GroundingDecision, GroundingPort } from '../../modules/ports/grounding-port.js';

export class FakeGrounding implements GroundingPort {
  constructor(
    private readonly grounded = true,
    private readonly trace: readonly TraceEvent[] = [],
  ) {}

  async check(
    _query: string,
    _answerText: string,
    _evidenceText: string,
  ): Promise<Result<GroundingDecision, GroundingError>> {
    return ok({ grounded: this.grounded, trace: this.trace });
  }
}
