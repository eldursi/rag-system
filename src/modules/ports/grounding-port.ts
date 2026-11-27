// GroundingPort: Guardrails contextual grounding behind an AWS-free boundary.
import type { Result } from '../../core/result/result.js';
import type { TraceEvent } from '../../core/entities/entities.js';
import type { GroundingError } from '../../core/errors/errors.js';

export interface GroundingDecision {
  readonly grounded: boolean;
  readonly trace?: readonly TraceEvent[];
}

// AnswerPolicy calls it once per answer, so no answer ships ungrounded (AGENTS.md rule 5).
export interface GroundingPort {
  // `query` is required: the contextual-grounding policy rejects an ApplyGuardrail call without it
  // ("Grounding source, query and content to guard are required").
  check(
    query: string,
    answerText: string,
    evidenceText: string,
  ): Promise<Result<GroundingDecision, GroundingError>>;
}
