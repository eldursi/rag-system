// AnswerPolicy module: the single post-retrieval gate for grounding and graceful refusal.
// Keeping this in one module enforces docs/01 §10: every answer path is checked the same way.
import { ok, type Result } from '../../core/result/result.js';
import type { Answer, Evidence, ResponseCitation } from '../../core/entities/entities.js';
import type { GroundingError } from '../../core/errors/errors.js';
import type { GroundingPort } from '../ports/grounding-port.js';
import type { AnswerabilityPort } from '../ports/answerability-port.js';

// The single graceful-refusal message (ADR-0008) - honest refusal over a
// confident guess.
export const REFUSAL_TEXT = "I couldn't find a grounded answer in the docs.";

// What the user sees when the input-output guardrail blocks the question (ticket 72,
// D-155). Still a refusal (`refused: true`), never an error.
export const GUARDRAIL_BLOCK_TEXT = "I can't help with this request.";

// Resolves internal Evidence citations into caller-facing ResponseCitations (the C1 boundary
// enforcement, done in ONE place so every answer path is consistent). Drops any citation whose
// passageRef does not resolve to a real passage (no dangling refs ship), and dedupes by passage so
// each supporting source is listed once regardless of how many answer spans reference it.
function resolveCitations(evidence: Evidence): ResponseCitation[] {
  const seen = new Set<number>();
  // RetrieveAndGenerate lists the SAME source under several generated-response-parts, so the
  // retrieval adapter emits it as multiple passages with distinct passageRefs. Deduping by index
  // alone leaves those content-identical duplicates in the list (a source cited twice). Collapse by
  // content identity (source + title + text) so each distinct source appears once (D-86).
  const seenContent = new Set<string>();
  const out: ResponseCitation[] = [];
  for (const c of evidence.citations) {
    if (seen.has(c.passageRef)) continue;
    const passage = evidence.passages[c.passageRef];
    if (!passage) continue; // C1: a citation that doesn't resolve to a passage is never returned
    seen.add(c.passageRef);
    const contentKey = `${passage.sourceUri ?? ''}␟${passage.title ?? ''}␟${passage.text}`;
    if (seenContent.has(contentKey)) continue; // same source content already listed once
    seenContent.add(contentKey);
    out.push({
      snippet: passage.text,
      ...(passage.title ? { title: passage.title } : {}),
      ...(passage.sourceUri ? { sourceUri: passage.sourceUri } : {}),
      ...(passage.modifiedAt !== undefined ? { modifiedAt: passage.modifiedAt } : {}),
    });
  }
  return out;
}

// The single answer gate (AGENTS.md rule 5, D-49): every answer passes here. Takes a synthesised
// answer + its evidence, runs the grounding check, and on failure returns a GRACEFUL refusal
// (a valid Answer with refused=true) - never a block page, never an ungrounded answer.
export class AnswerPolicy {
  // Injects the grounding boundary so production can call Guardrails while tests use a fake
  // without leaking AWS types into the application layer. `answerability` is OPTIONAL (roadmap R1):
  // when wired, a grounded reply that is a NON-answer ("I couldn't find it") becomes a deterministic
  // refusal; when absent, behaviour is unchanged.
  constructor(
    private readonly grounding: GroundingPort,
    private readonly answerability?: AnswerabilityPort,
  ) {}

  // Finalises an answer by checking it against the evidence and returning either a grounded
  // answer or the documented graceful refusal, preventing ungrounded text from shipping.
  async finalise(query: string, answerText: string, evidence: Evidence): Promise<Result<Answer, GroundingError>> {
    // Nothing to ground or cite -> graceful refusal BEFORE calling Guardrails (ADR-0008). An
    // empty answer or zero passages has no support to assess - sending it to
    // ApplyGuardrail would either 502 on empty content or "pass" vacuously and ship an empty
    // answer. We also refuse when no citation resolves: a high-accuracy answer that can't be
    // backed by a real passage must not ship (C1) - honest refusal over an uncited guess.
    // The generation adapter's trace (for example `guardrail-intervened/input`, ticket 15, D-99, D-108: the in-call
    // input guardrail blocked the question) is carried on the refusal, so the audit records its kind.
    const citations = resolveCitations(evidence);
    if (answerText.trim() === '' || evidence.passages.length === 0 || citations.length === 0) {
      const text = evidence.guardrailBlocked ? GUARDRAIL_BLOCK_TEXT : REFUSAL_TEXT;
      return ok({ text, citations: [], refused: true, ...(evidence.trace ? { trace: evidence.trace } : {}) });
    }

    // KB-4: RetrieveAndGenerate repeats a reference once per citation span; each repeat would
    // bill grounding text units again. The check reads text only, so identical text counts once.
    const evidenceText = [...new Set(evidence.passages.map((p) => p.text))].join('\n');
    // The query is required by the live contextual-grounding policy (found via deploy test).
    const checked = await this.grounding.check(query, answerText, evidenceText);
    if (!checked.ok) return checked; // backend failure -> surface as a typed error

    if (!checked.value.grounded) {
      // Graceful refusal; carry the block trace so the serving/audit layer can log it for tuning.
      return ok({ text: REFUSAL_TEXT, citations: [], refused: true, trace: checked.value.trace });
    }

    // Answerability gate (roadmap R1 / ADR-0008 amendment): grounding confirmed the answer is
    // FAITHFUL, but a faithful "I couldn't find this in the docs" is a NON-answer that must refuse
    // deterministically instead of shipping with a weak citation (the measured 2026-07-28 gap).
    // Refuse ONLY on an explicit non-answer verdict; a judge backend outage FAILS OPEN (the grounding
    // gate already ran) so a judge hiccup never refuses good answers.
    //
    // Scope: every answer. Since D-53 every answer comes from answer generation; the exact tier
    // that answered from deterministic passage text, and so skipped the judge, is gone (D-68).
    if (this.answerability) {
      const judged = await this.answerability.assess(query, answerText);
      if (judged.ok && !judged.value.answerable) {
        return ok({ text: REFUSAL_TEXT, citations: [], refused: true, trace: judged.value.trace });
      }
      // Fail open, but not silently (review L4, D-105): the audit record keeps the outage.
      if (!judged.ok) {
        const trace = [{ step: 0, type: judged.error.kind, detail: judged.error.message }];
        return ok({ text: answerText, citations, refused: false, trace });
      }
    }
    return ok({ text: answerText, citations, refused: false });
  }
}
