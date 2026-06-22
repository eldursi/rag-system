// AnswerPolicy module: the single post-retrieval gate for grounding and graceful refusal.
// Keeping this in one module enforces docs/01 §10: every answer path is checked the same way.
import { ok, type Result } from '../../core/result/result.js';
import type { Answer, Evidence, ResponseCitation } from '../../core/entities/entities.js';
import type { GroundingError } from '../../core/errors/errors.js';
import type { GroundingPort } from '../ports/grounding-port.js';

// The single graceful-refusal message (invariant R1 / ADR-0008) — honest refusal over a
// confident guess.
export const REFUSAL_TEXT = "I couldn't find a grounded answer in the docs.";

// Resolves internal Evidence citations into caller-facing ResponseCitations (the C1 boundary
// enforcement, done in ONE place so every answer path is consistent). Drops any citation whose
// passageRef does not resolve to a real passage (no dangling refs ship), and dedupes by passage so
// each supporting source is listed once regardless of how many answer spans reference it.
function resolveCitations(evidence: Evidence): ResponseCitation[] {
  const seen = new Set<number>();
  const out: ResponseCitation[] = [];
  for (const c of evidence.citations) {
    if (seen.has(c.passageRef)) continue;
    const passage = evidence.passages[c.passageRef];
    if (!passage) continue; // C1: a citation that doesn't resolve to a passage is never returned
    seen.add(c.passageRef);
    out.push({
      snippet: passage.text,
      ...(passage.title ? { title: passage.title } : {}),
      ...(passage.sourceUri ? { sourceUri: passage.sourceUri } : {}),
    });
  }
  return out;
}

// ONE AnswerPolicy across ALL answer paths (docs/01 §10 / ticket #10): take a synthesised
// answer + its evidence, run the grounding check, and on failure return a GRACEFUL refusal
// (a valid Answer with refused=true) — never a block page, never an ungrounded answer.
// Routing every path through here is what stops simple/exact/live answers shipping ungrounded.
export class AnswerPolicy {
  // Injects the grounding boundary so production can call Guardrails while tests use a fake
  // without leaking AWS types into the application layer.
  constructor(private readonly grounding: GroundingPort) {}

  // Finalises an answer by checking it against the evidence and returning either a grounded
  // answer or the documented graceful refusal, preventing ungrounded text from shipping.
  async finalise(answerText: string, evidence: Evidence): Promise<Result<Answer, GroundingError>> {
    const evidenceText = evidence.passages.map((p) => p.text).join('\n');
    const checked = await this.grounding.check(answerText, evidenceText);
    if (!checked.ok) return checked; // backend failure -> surface as a typed error

    if (!checked.value.grounded) {
      // Graceful refusal; carry the block trace so the serving/audit layer can log it for tuning.
      return ok({ text: REFUSAL_TEXT, citations: [], refused: true, trace: checked.value.trace });
    }
    return ok({ text: answerText, citations: resolveCitations(evidence), refused: false });
  }
}
