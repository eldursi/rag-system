// GuardrailsGrounding: the production GroundingPort adapter over Bedrock Guardrails contextual
// grounding (ApplyGuardrail). AnswerPolicy calls this once per answer, on every answer (D-49).
// The grounding threshold still needs calibration with the eval harness (ADR-0002); this adapter
// just calls the guardrail it is given.
//
// ADR-0008 stance encoded here: BLOCK-only (MASK unsupported). Any guardrail intervention is
// treated as "not grounded", which AnswerPolicy turns into a GRACEFUL refusal - never a block
// page. AGENTS.md rules: 1 (eu-west-1 client, client.ts), 3 (AWS types confined here), 4 (no
// throwing across the boundary - failures become a typed GroundingError in a Result).
//
// CONTEXTUAL GROUNDING REQUIRES ALL THREE inputs (confirmed live 2026-06-23): grounding_source
// (evidence), query, and guard_content (answer). ApplyGuardrail REJECTS a contextual-grounding
// call missing any of them ("Grounding source, query and content to guard are required"). The
// query is now threaded through GroundingPort.check(query, answer, evidence). With the query
// present, a RELEVANCE filter could also be enabled later (our guardrail currently configures
// only GROUNDING).
import {
  ApplyGuardrailCommand,
  type ApplyGuardrailResponse,
  type GuardrailContextualGroundingFilter,
} from '@aws-sdk/client-bedrock-runtime';
import { ok, err, type Result } from '../../core/result/result.js';
import type { TraceEvent } from '../../core/entities/entities.js';
import { errorMessage, type GroundingError } from '../../core/errors/errors.js';
import type { GroundingDecision, GroundingPort } from '../../modules/ports/grounding-port.js';
import type { AwsSendClient } from '../aws-send-client.js';

// Narrow client surface (just `send`) so tests substitute a fake without the full SDK client.
export type GuardrailClient = AwsSendClient;

export interface GuardrailsGroundingConfig {
  readonly guardrailIdentifier: string;
  readonly guardrailVersion: string;
}

// Maxima for the contextual-grounding policy's three inputs, from the Bedrock service quota table
// (https://docs.aws.amazon.com/general/latest/gr/bedrock.html, verified 2026-09-24): in eu-west-1
// the source is 50 text units (not the 100 the user guide quotes), the query 1, the response 5;
// 1 text unit = 1,000 characters, none adjustable. The edge accepts 4,000-character questions
// (D-32), so each input is clamped here, not rejected: retrieval still sees the whole question, and
// the trace records the clamp. AWS does not document the behaviour on exceed. A clamped answer
// is refused, because its tail was never checked (review M2, D-105).
const GROUNDING_SOURCE_MAX_CHARS = 50_000;
const QUERY_MAX_CHARS = 1_000;
const GUARD_CONTENT_MAX_CHARS = 5_000;

interface Clamped {
  readonly text: string;
  readonly truncated: boolean;
}

function clamp(text: string, max: number): Clamped {
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

// Serialises a contextual-grounding filter into a TraceEvent for refusal tuning/audit (ADR-0008:
// log every block with its trace) without leaking SDK types past the boundary.
function filterToTrace(filter: GuardrailContextualGroundingFilter, step: number): TraceEvent {
  return {
    step,
    type: `grounding:${filter.type ?? 'UNKNOWN'}`,
    detail: `score=${filter.score ?? '?'} threshold=${filter.threshold ?? '?'} action=${filter.action ?? '?'}`,
  };
}

export class GuardrailsGrounding implements GroundingPort {
  // Client is injected so the composition root owns region-pinned wiring (client.ts) and tests
  // pass a mock - keeping this adapter free of live AWS calls (ADR-0013).
  constructor(
    private readonly client: GuardrailClient,
    private readonly config: GuardrailsGroundingConfig,
  ) {}

  // Checks the answer against its evidence via ApplyGuardrail. grounded = the guardrail did NOT
  // intervene; any intervention → grounded:false → AnswerPolicy graceful refusal (ADR-0008).
  async check(
    query: string,
    answerText: string,
    evidenceText: string,
  ): Promise<Result<GroundingDecision, GroundingError>> {
    const evidence = clamp(evidenceText, GROUNDING_SOURCE_MAX_CHARS);
    const question = clamp(query, QUERY_MAX_CHARS);
    const answer = clamp(answerText, GUARD_CONTENT_MAX_CHARS);
    const truncated = [
      evidence.truncated ? 'grounding_source' : '',
      question.truncated ? 'query' : '',
      answer.truncated ? 'guard_content' : '',
    ].filter(Boolean);

    try {
      const resp = (await this.client.send(
        new ApplyGuardrailCommand({
          guardrailIdentifier: this.config.guardrailIdentifier,
          guardrailVersion: this.config.guardrailVersion,
          source: 'OUTPUT', // we are assessing the generated answer, not user input
          content: [
            // All three are REQUIRED by the contextual-grounding policy: evidence (grounding
            // source), the original query, and the answer (guarded content). Each is clamped to
            // its documented maximum above.
            { text: { text: evidence.text, qualifiers: ['grounding_source'] } },
            { text: { text: question.text, qualifiers: ['query'] } },
            { text: { text: answer.text, qualifiers: ['guard_content'] } },
          ],
        }),
      )) as ApplyGuardrailResponse;

      // Surface the contextual-grounding filters as trace, so refusals are explainable/tunable.
      const filters =
        resp.assessments?.flatMap((a) => a.contextualGroundingPolicy?.filters ?? []) ?? [];
      const trace = filters.map((f, i) => filterToTrace(f, i));
      // A check run on shortened input must never look like a check run on the whole thing - the
      // refusal path is exactly where an operator asks what the guardrail actually saw.
      if (truncated.length > 0) {
        trace.push({
          step: trace.length,
          type: 'grounding:input-truncated',
          detail: `clamped to documented maxima: ${truncated.join(', ')}`,
        });
      }

      if (resp.action === 'GUARDRAIL_INTERVENED') {
        // Any intervention → not grounded → AnswerPolicy graceful refusal (ADR-0008 BLOCK-only).
        return ok({ grounded: false, ...(trace.length ? { trace } : {}) });
      }
      // FAIL CLOSED: action='NONE' is only trustworthy if a GROUNDING filter ACTUALLY ran. The
      // guardrail configures no RELEVANCE filter, so a RELEVANCE-only response proves nothing.
      // A misprovisioned guardrail (wrong id/version, GROUNDING disabled) thus 502s every query -
      // the safe failure mode for the honest-refusal launch gate (grounding never fail-softs).
      const groundingFilters = filters.filter((f) => f.type === 'GROUNDING');
      if (groundingFilters.length === 0) {
        return err({
          kind: 'grounding/backend-unavailable',
          message: 'contextual grounding (GROUNDING filter) did not run - check the guardrail id/version',
        });
      }
      // DEFENSE IN DEPTH: do NOT trust the top-level action alone. If the
      // GROUNDING filter ITSELF reports the answer is ungrounded - detected=true, action=BLOCKED,
      // or score below its threshold - refuse, even if the guardrail's configured filter action is
      // NONE (detect-but-don't-block) so the top-level action stayed 'NONE'. This makes grounding
      // correct regardless of how the guardrail's action is provisioned (CfnGuardrail sets BLOCK,
      // but config can drift).
      const ungrounded = groundingFilters.some(
        (f) =>
          f.detected === true ||
          f.action === 'BLOCKED' ||
          (typeof f.score === 'number' && typeof f.threshold === 'number' && f.score < f.threshold),
      );
      // FAIL CLOSED on a clamped answer (review M2): the guardrail checked only the first
      // GUARD_CONTENT_MAX_CHARS characters, so the rest is unchecked and the answer must not ship.
      if (ungrounded || answer.truncated) {
        return ok({ grounded: false, ...(trace.length ? { trace } : {}) });
      }
      return ok({ grounded: true, ...(trace.length ? { trace } : {}) });
    } catch (e) {
      // Only one GroundingError kind exists; a Guardrails failure must not throw across the port.
      // Grounding never fails soft, so the kind does not change behaviour. A permanent/transient
      // split like RetrievalError's would help the operator; it is not done.
      return err({ kind: 'grounding/backend-unavailable', message: errorMessage(e) });
    }
  }
}
