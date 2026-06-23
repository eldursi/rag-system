// GuardrailsGrounding: the production GroundingPort adapter over Bedrock Guardrails contextual
// grounding (ApplyGuardrail). AnswerPolicy calls this on the non-agentic answer paths so no path
// ships ungrounded (docs/01 §10, ADR-0008).
//
// GATE NOTE: like BedrockRetrieval, this is built ahead of the bake-off gate on explicit user
// instruction and de-risked the same way — written against the VERIFIED shipped SDK shapes
// (@aws-sdk/client-bedrock-runtime 3.1073.0), exercised ONLY with an injected mock client (zero
// live AWS calls, ADR-0013). STILL BLOCKED until the gate/eval: the actual guardrail must be
// provisioned, and the grounding THRESHOLD is calibrated later with the eval harness (ADR-0002).
// This adapter does not own either — it just calls a guardrail it is given.
//
// ADR-0008 stance encoded here: BLOCK-only (MASK unsupported). Any guardrail intervention is
// treated as "not grounded", which AnswerPolicy turns into a GRACEFUL refusal — never a block
// page. Invariants: #1 (eu-west-1 client, client.ts), #2 (AWS types confined here), #4 (no
// throwing across the boundary — failures become a typed GroundingError in a Result).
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
import type { GroundingError } from '../../core/errors/errors.js';
import type { GroundingDecision, GroundingPort } from '../../modules/ports/grounding-port.js';

// Narrow client surface (just `send`) so tests substitute a fake without the full SDK client.
export interface GuardrailClient {
  send(command: unknown): Promise<unknown>;
}

export interface GuardrailsGroundingConfig {
  readonly guardrailIdentifier: string;
  readonly guardrailVersion: string;
}

// Serialises a contextual-grounding filter into a TraceEvent for refusal tuning/audit (ticket #10
// "log every block with its traceEvent") without leaking SDK types past the boundary.
function filterToTrace(filter: GuardrailContextualGroundingFilter, step: number): TraceEvent {
  return {
    step,
    type: `grounding:${filter.type ?? 'UNKNOWN'}`,
    detail: `score=${filter.score ?? '?'} threshold=${filter.threshold ?? '?'} action=${filter.action ?? '?'}`,
  };
}

export class GuardrailsGrounding implements GroundingPort {
  // Client is injected so the composition root owns region-pinned wiring (client.ts) and tests
  // pass a mock — keeping this adapter free of live AWS calls (ADR-0013).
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
    try {
      const resp = (await this.client.send(
        new ApplyGuardrailCommand({
          guardrailIdentifier: this.config.guardrailIdentifier,
          guardrailVersion: this.config.guardrailVersion,
          source: 'OUTPUT', // we are assessing the generated answer, not user input
          content: [
            // All three are REQUIRED by the contextual-grounding policy: evidence (grounding
            // source), the original query, and the answer (guarded content).
            { text: { text: evidenceText, qualifiers: ['grounding_source'] } },
            { text: { text: query, qualifiers: ['query'] } },
            { text: { text: answerText, qualifiers: ['guard_content'] } },
          ],
        }),
      )) as ApplyGuardrailResponse;

      // Surface the contextual-grounding filters as trace, so refusals are explainable/tunable.
      const filters =
        resp.assessments?.flatMap((a) => a.contextualGroundingPolicy?.filters ?? []) ?? [];
      const trace = filters.map((f, i) => filterToTrace(f, i));

      if (resp.action === 'GUARDRAIL_INTERVENED') {
        // Any intervention → not grounded → AnswerPolicy graceful refusal (ADR-0008 BLOCK-only).
        return ok({ grounded: false, ...(trace.length ? { trace } : {}) });
      }
      // FAIL CLOSED: action='NONE' is only trustworthy if a GROUNDING filter ACTUALLY ran. We
      // require the GROUNDING type specifically (not just any contextual filter): this port has no
      // query, so it cannot drive RELEVANCE, and a guardrail returning only RELEVANCE would
      // otherwise be accepted as "grounded" without ever proving support (Codex full review, High).
      // A misprovisioned guardrail (wrong id/version, GROUNDING disabled) thus 502s every query —
      // the safe failure mode for the honest-refusal launch gate (grounding never fail-softs).
      const groundingFilters = filters.filter((f) => f.type === 'GROUNDING');
      if (groundingFilters.length === 0) {
        return err({
          kind: 'grounding/backend-unavailable',
          message: 'contextual grounding (GROUNDING filter) did not run — check the guardrail id/version',
        });
      }
      // DEFENSE IN DEPTH (Codex full review H3): do NOT trust the top-level action alone. If the
      // GROUNDING filter ITSELF reports the answer is ungrounded — detected=true, action=BLOCKED,
      // or score below its threshold — refuse, even if the guardrail's configured filter action is
      // NONE (detect-but-don't-block) so the top-level action stayed 'NONE'. This makes grounding
      // correct regardless of how the guardrail's action is provisioned (CfnGuardrail sets BLOCK,
      // but config can drift).
      const ungrounded = groundingFilters.some(
        (f) =>
          f.detected === true ||
          f.action === 'BLOCKED' ||
          (typeof f.score === 'number' && typeof f.threshold === 'number' && f.score < f.threshold),
      );
      if (ungrounded) {
        return ok({ grounded: false, ...(trace.length ? { trace } : {}) });
      }
      return ok({ grounded: true, ...(trace.length ? { trace } : {}) });
    } catch (e) {
      // Only one GroundingError kind exists; a Guardrails failure must not throw across the port.
      // FOLLOW-UP (Codex Low, deferred — not a correctness bug): grounding never fail-softs, so the
      // kind doesn't change behaviour, but production should split permanent config/IAM/id failures
      // (AccessDenied / ResourceNotFound / bad guardrail id) from transient ones, like RetrievalError.
      const message = (e as { message?: string } | null)?.message ?? String(e);
      return err({ kind: 'grounding/backend-unavailable', message });
    }
  }
}
