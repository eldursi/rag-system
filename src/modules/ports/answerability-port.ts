// AnswerabilityPort contract (roadmap R1, ADR-0008 amendment): hides the LLM answerability judge
// behind an AWS-free boundary so AnswerPolicy can turn a grounded NON-answer into a deterministic
// graceful refusal. Complements GroundingPort - grounding checks FAITHFULNESS (is the answer
// supported by the evidence), this checks ANSWERABILITY (does the answer actually answer the
// question, or is it an "I couldn't find it" that grounding passes because it's a faithful non-answer).
//
// Why it exists: measured 2026-07-28, out-of-corpus questions produced a grounded "I couldn't find
// this in the docs" that shipped as `refused:false` with a weak citation. A top-1 retrieval-score
// gate can't catch it (in/out scores overlap on this corpus - see docs/14 R1), so we ask a narrow
// yes/no LLM judge instead.
import type { Result } from '../../core/result/result.js';
import type { TraceEvent } from '../../core/entities/entities.js';
import type { AnswerabilityError } from '../../core/errors/errors.js';

export interface AnswerabilityDecision {
  // true = the reply actually answers the question; false = it's a non-answer (a grounded
  // "couldn't find it", an apology, or empty) that must become a graceful refusal.
  readonly answerable: boolean;
  readonly trace?: readonly TraceEvent[];
}

export interface AnswerabilityPort {
  // A backend failure FAILS OPEN (returns an error the caller ignores toward answering) because the
  // grounding gate has already run - the judge is a refinement, not the primary honesty gate, so a
  // judge outage must not refuse every query.
  assess(query: string, answerText: string): Promise<Result<AnswerabilityDecision, AnswerabilityError>>;
}
