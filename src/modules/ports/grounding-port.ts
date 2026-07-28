// GroundingPort contract: hides Guardrails contextual-grounding behind an AWS-free boundary
// so AnswerPolicy can enforce refusal consistently across all answer paths.
import type { Result } from '../../core/result/result.js';
import type { TraceEvent } from '../../core/entities/entities.js';
import type { GroundingError } from '../../core/errors/errors.js';

export interface GroundingDecision {
  readonly grounded: boolean;
  readonly trace?: readonly TraceEvent[];
}

// External-boundary port: Guardrails adapter (BLOCK-only, ADR-0008) + fake. The AnswerPolicy
// module applies this on EVERY answer path - agentic in-call via policyConfiguration,
// non-agentic paths via ApplyGuardrail - so no path ships ungrounded (docs/01 §10).
export interface GroundingPort {
  // Checks whether an answer is supported by its evidence, because ungrounded answers must be
  // refused gracefully instead of returned. Trace is carried for refusal audit/tuning logs.
  //
  // `query` is REQUIRED: the live Bedrock contextual-grounding policy rejects an ApplyGuardrail
  // call that omits the query ("Grounding source, query and content to guard are required") -
  // found via a live deploy test 2026-06-23. So all three are threaded: query +
  // evidence (grounding_source) + answer (guard_content).
  check(
    query: string,
    answerText: string,
    evidenceText: string,
  ): Promise<Result<GroundingDecision, GroundingError>>;
}
