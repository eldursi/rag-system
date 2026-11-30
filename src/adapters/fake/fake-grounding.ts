// Test double (ADR-0012): a pinned grounding decision. `grounded=false` exercises the refusal path.
import { ok, type Result } from '../../core/result/result.js';
import type { Step } from '../../core/entities/entities.js';
import type { GroundingError } from '../../core/errors/errors.js';
import type { GroundingDecision, GroundingPort } from '../../modules/ports/grounding-port.js';

export class FakeGrounding implements GroundingPort {
  constructor(
    private readonly grounded = true,
    private readonly steps: readonly Step[] = [],
  ) {}

  async check(
    _question: string,
    _answerText: string,
    _evidenceText: string,
  ): Promise<Result<GroundingDecision, GroundingError>> {
    return ok({ grounded: this.grounded, steps: this.steps });
  }
}
