// GuardrailsGrounding: the production GroundingPort adapter over Bedrock Guardrails contextual
// grounding (ApplyGuardrail). AnswerPolicy calls this on the non-agentic answer paths so no path
// ships ungrounded (docs/01 §10, ADR-0008).
//
// Current proof: this adapter is wired to the deployed Guardrail through the single RagStack and
// uses the verified shipped SDK shapes (@aws-sdk/client-bedrock-runtime 3.1073.0). The grounding
// threshold still needs calibration with the eval harness (ADR-0002); this adapter just calls the
// guardrail it is given.
//
// ADR-0008 stance encoded here: BLOCK-only (MASK unsupported). Any guardrail intervention is
// treated as "not grounded", which AnswerPolicy turns into a GRACEFUL refusal - never a block
// page. Invariants: #1 (eu-west-1 client, client.ts), #2 (AWS types confined here), #4 (no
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

// Maxima for the contextual-grounding policy's three inputs.
//
// The user-guide prose page advertises "a maximum of 100,000 characters for grounding source,
// 1,000 characters for query, and 5,000 characters for response"
// (https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html)
// - but that page states ONE number and the real quota is REGION-SPLIT, which it never mentions.
// The binding figures are in the service quota table
// (https://docs.aws.amazon.com/general/latest/gr/bedrock.html), verified 2026-09-24:
//
//   Contextual grounding source length in text units
//     -> "us-east-1: 100, us-west-2: 100, Each of the other supported Regions: 50"   NOT adjustable
//   Contextual grounding query length in text units     -> Each supported Region: 1  NOT adjustable
//   Contextual grounding response length in text units  -> Each supported Region: 5  NOT adjustable
//
// 1 text unit = up to 1,000 characters, and the three reconcile exactly against the policy's
// 106-text-unit maximum input size (100 + 1 + 5).
//
// THIS SYSTEM IS eu-west-1 ONLY, which falls in "each of the other supported Regions". The
// grounding-source ceiling here is therefore 50 text units = 50,000 characters - HALF what the
// prose page advertises. Clamping at 100,000 let this adapter build a request that exceeds the
// region's documented, non-adjustable quota; AWS does not state what happens then, which is the
// same undocumented-behaviour trap the clamp below exists to avoid, so we stay under it.
// Because `numberOfResults` x chunk size drives the evidence length, this is reachable with
// ordinary configuration, not only by a pathological document.
//
// The serving edge accepts questions up to 4,000 characters - four times the query maximum - and
// nothing shortened them on the way here. AWS does not document the behaviour on exceed, and both
// possibilities are bad: an exception maps to grounding/backend-unavailable -> 502 AFTER the
// caller has already paid for RetrieveAndGenerate, while a silent truncation or skip would
// quietly weaken the RELEVANCE score that ADR-0008's refusal gate rests on. Clamping here removes
// both without depending on which one it is.
//
// Clamped here rather than rejected at the edge deliberately: retrieval still sees the whole
// question, so an engineer pasting a stack trace still gets an answer. The cost is that relevance
// is judged on the first 1,000 characters - if the real intent sits in the tail, relevance scores
// low and the answer is refused. That is the fail-closed direction, and it is recorded in the
// trace rather than being invisible.
// 50 text units x 1,000 chars - the eu-west-1 ceiling, NOT the 100,000 the prose page quotes.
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
      // FAIL CLOSED: action='NONE' is only trustworthy if a GROUNDING filter ACTUALLY ran. We
      // require the GROUNDING type specifically (not just any contextual filter): this port has no
      // query, so it cannot drive RELEVANCE, and a guardrail returning only RELEVANCE would
      // otherwise be accepted as "grounded" without ever proving support (Codex full review, High).
      // A misprovisioned guardrail (wrong id/version, GROUNDING disabled) thus 502s every query -
      // the safe failure mode for the honest-refusal launch gate (grounding never fail-softs).
      const groundingFilters = filters.filter((f) => f.type === 'GROUNDING');
      if (groundingFilters.length === 0) {
        return err({
          kind: 'grounding/backend-unavailable',
          message: 'contextual grounding (GROUNDING filter) did not run - check the guardrail id/version',
        });
      }
      // DEFENSE IN DEPTH (Codex full review H3): do NOT trust the top-level action alone. If the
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
      if (ungrounded) {
        return ok({ grounded: false, ...(trace.length ? { trace } : {}) });
      }
      return ok({ grounded: true, ...(trace.length ? { trace } : {}) });
    } catch (e) {
      // Only one GroundingError kind exists; a Guardrails failure must not throw across the port.
      // FOLLOW-UP (Codex Low, deferred - not a correctness bug): grounding never fail-softs, so the
      // kind doesn't change behaviour, but production should split permanent config/IAM/id failures
      // (AccessDenied / ResourceNotFound / bad guardrail id) from transient ones, like RetrievalError.
      return err({ kind: 'grounding/backend-unavailable', message: errorMessage(e) });
    }
  }
}
