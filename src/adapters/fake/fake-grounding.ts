// FakeGrounding adapter: simulates Guardrails contextual grounding for AnswerPolicy tests.
// It makes grounded and refusal paths deterministic without calling Bedrock Guardrails.
import { ok, type Result } from '../../core/result/result.js';
import type { TraceEvent } from '../../core/entities/entities.js';
import type { GroundingError } from '../../core/errors/errors.js';
import type { GroundingDecision, GroundingPort } from '../../modules/ports/grounding-port.js';

// In-memory fake of the Guardrails contextual-grounding check (test double - ADR-0012).
// Construct with `grounded=false` to exercise the graceful-refusal path.
export class FakeGrounding implements GroundingPort {
  // Pins the grounding decision and optional trace so tests can force answer, refusal, and
  // refusal-audit behavior.
  constructor(
    private readonly grounded = true,
    private readonly trace: readonly TraceEvent[] = [],
  ) {}

  // Returns the configured grounding result, because AnswerPolicy tests need to exercise
  // policy behavior rather than Guardrails scoring.
  async check(
    _query: string,
    _answerText: string,
    _evidenceText: string,
  ): Promise<Result<GroundingDecision, GroundingError>> {
    return ok({ grounded: this.grounded, trace: this.trace });
  }
}
