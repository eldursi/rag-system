// AnswerPolicy: the single post-generation gate for grounding and graceful refusal (AGENTS.md
// rule 5). Every answer path is checked here, the same way.
import { ok, type Result } from '../../core/result/result.js';
import type { Answer, Evidence, ResponseCitation } from '../../core/entities/entities.js';
import type { GroundingError } from '../../core/errors/errors.js';
import type { GroundingPort } from '../ports/grounding-port.js';
import type { AnswerabilityPort } from '../ports/answerability-port.js';

// The graceful-refusal message (ADR-0008): an honest refusal over a confident guess.
export const REFUSAL_TEXT = "I couldn't find a grounded answer in the docs.";

// What the user sees when the input-output guardrail blocks the question. Still a refusal
// (`refused: true`), never an error. `contracts/query-response.contract.json` pins the text.
export const GUARDRAIL_BLOCK_TEXT = "I can't help with this request.";

// Resolves internal Evidence citations into caller-facing ResponseCitations. Drops a citation whose
// passageRef does not resolve to a real passage, and lists each supporting source once however
// many answer spans reference it.
function resolveCitations(evidence: Evidence): ResponseCitation[] {
  const seen = new Set<number>();
  // RetrieveAndGenerate lists the same source under several response parts, so the adapter emits
  // it as several passages with distinct passageRefs. Collapse by content (source + title + text)
  // so each distinct source appears once.
  const seenContent = new Set<string>();
  const out: ResponseCitation[] = [];
  for (const c of evidence.citations) {
    if (seen.has(c.passageRef)) continue;
    const passage = evidence.passages[c.passageRef];
    if (!passage) continue; // a citation that does not resolve to a passage is never returned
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

// On a failed check it returns a graceful refusal (a valid Answer with refused=true), never an
// ungrounded answer.
export class AnswerPolicy {
  // `answerability` is optional: when set, a grounded reply that is a non-answer ("I couldn't find
  // it") becomes a refusal.
  constructor(
    private readonly grounding: GroundingPort,
    private readonly answerability?: AnswerabilityPort,
  ) {}

  async finalise(query: string, answerText: string, evidence: Evidence): Promise<Result<Answer, GroundingError>> {
    // Nothing to ground or cite: refuse before calling Guardrails. ApplyGuardrail would either fail
    // on empty content or pass vacuously. An answer with no resolvable citation must not ship either.
    // The adapter's trace (for example `guardrail-intervened/input`) is carried on the refusal, so
    // the audit record keeps its kind.
    const citations = resolveCitations(evidence);
    if (answerText.trim() === '' || evidence.passages.length === 0 || citations.length === 0) {
      const text = evidence.guardrailBlocked ? GUARDRAIL_BLOCK_TEXT : REFUSAL_TEXT;
      return ok({ text, citations: [], refused: true, ...(evidence.trace ? { trace: evidence.trace } : {}) });
    }

    // RetrieveAndGenerate repeats a reference once per citation span, and each repeat would bill
    // grounding text units again. The check reads text only, so identical text counts once.
    const evidenceText = [...new Set(evidence.passages.map((p) => p.text))].join('\n');
    // Contextual grounding needs all 3 inputs: source, query, answer.
    const checked = await this.grounding.check(query, answerText, evidenceText);
    if (!checked.ok) return checked;

    if (!checked.value.grounded) {
      return ok({ text: REFUSAL_TEXT, citations: [], refused: true, trace: checked.value.trace });
    }

    // Grounding confirmed the answer is faithful, but a faithful "I couldn't find this in the docs"
    // is a non-answer that must refuse rather than ship with a weak citation. Refuse only on an
    // explicit non-answer verdict; a judge outage fails open, because grounding already ran.
    if (this.answerability) {
      const judged = await this.answerability.assess(query, answerText);
      if (judged.ok && !judged.value.answerable) {
        return ok({ text: REFUSAL_TEXT, citations: [], refused: true, trace: judged.value.trace });
      }
      // Fail open, but not silently: the audit record keeps the outage.
      if (!judged.ok) {
        const trace = [{ step: 0, type: judged.error.kind, detail: judged.error.message }];
        return ok({ text: answerText, citations, refused: false, trace });
      }
    }
    return ok({ text: answerText, citations, refused: false });
  }
}
