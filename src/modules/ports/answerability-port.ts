// AnswerabilityPort: the model judge that lets AnswerPolicy turn a grounded non-answer into a
// refusal. Grounding checks faithfulness (is the answer supported by the evidence); this checks
// whether the answer answers the question. Out-of-corpus questions produced a faithful "I couldn't
// find this in the docs" that shipped with a weak citation, and a retrieval-score threshold cannot
// catch it, because in-corpus and out-of-corpus scores overlap.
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
  // A backend failure fails open: grounding has already run, so a judge outage must not refuse
  // every question.
  assess(query: string, answerText: string): Promise<Result<AnswerabilityDecision, AnswerabilityError>>;
}
