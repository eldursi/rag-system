// BedrockRetrieval: the production RetrievalPort adapter over the Managed Knowledge Base.
//
// GATE NOTE (read this): production AWS adapters are normally blocked until the bake-off (#2)
// is green (ADR-0011/0013, adapters/README). This adapter is built ahead of that gate on
// explicit user instruction, de-risked as follows: it is written against the *verified* SDK
// shapes (@aws-sdk/client-bedrock-agent-runtime 3.1073.0 — the same shapes Step 0 §5b proved
// and bakeoff.py uses), it defaults to foundationModelType=MANAGED with an optional CUSTOM
// modelArn so it survives EITHER bake-off outcome (invariant #7), and it is exercised only
// with an injected mock client — ZERO live AWS calls (ADR-0013). The one DoD item that still
// needs the console — a live integration test against a real account — remains pending.
//
// Invariants honoured: #1 (eu-west-1 client, see client.ts), #2 (AWS types confined to this
// adapter), #4 (no throwing across the boundary — every failure becomes a RetrievalError in a
// Result), #5 (agentic calls ALWAYS bound maxAgentIteration via buildAgenticConfig), #7
// (MANAGED unless a modelArn is pinned). The port is mode-parametrised, so a single adapter
// covers both API paths: `Retrieve` (mode='simple', the bedrock-kb path) and
// `AgenticRetrieveStream` (mode='agentic', the bedrock-agentic path). RetrievalPort therefore
// has ONE production adapter — it is NOT yet a proven real seam (a 2nd managed backend would be
// the second adapter; the fitness todo stays, ADR-0012).
import {
  RetrieveCommand,
  AgenticRetrieveStreamCommand,
  type AgenticRetrieveStreamResponseOutput,
  type AgenticRetrieveConfiguration,
  type KnowledgeBaseRetrievalResult,
} from '@aws-sdk/client-bedrock-agent-runtime';
import { ok, err, type Result } from '../../core/result/result.js';
import type { Citation, Evidence, Passage, Query, RetrievalMode, TraceEvent } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';
import type { RetrievalPort } from '../../modules/ports/retrieval-port.js';
import { buildAgenticConfig, type FoundationModel } from '../../modules/agentic/agentic-config.js';

// Minimal client surface the adapter needs. Narrowing to `send` keeps the adapter trivially
// testable with a fake `{ send }` and avoids depending on the full client class in tests.
export interface RuntimeClient {
  send(command: unknown): Promise<unknown>;
}

export interface BedrockRetrievalConfig {
  readonly knowledgeBaseId: string;
  // Defaults to MANAGED (invariant #7). A slice pins a modelArn only when the bake-off picks CUSTOM.
  readonly foundationModel?: FoundationModel;
  // Bounded by buildAgenticConfig (2–3); defaults to the project minimum. Never unbounded (#5).
  readonly maxAgentIteration?: number;
  // The Guardrail applied IN-CALL on the agentic path (invariant #6, BLOCK-only via the guardrail
  // config). docs/01 §10: agentic uses in-call policyConfiguration; non-agentic uses ApplyGuardrail
  // (the GroundingPort). AnswerPolicy still runs on every path as the single gate (belt-and-braces;
  // reconciling the double-grounding on the agentic path is a post-live-run follow-up).
  readonly guardrail?: { readonly guardrailId: string; readonly guardrailVersion: string };
}

// Maps an SDK error/exception to the RetrievalError union (invariant #4 — no throwing). The kind
// drives the Router's fail-soft policy, so the split matters (Codex review 2026-06-22):
//  - transient (timeout, throttling, internal, dependency, bad-gateway, network) → degradable;
//  - permanent (AccessDenied = IAM, ResourceNotFound = wrong KB id) → SURFACE, never degrade;
//  - invalid-query (ValidationException = our query shaping) → SURFACE.
function toRetrievalError(e: unknown): RetrievalError {
  const name = (e as { name?: string } | null)?.name ?? '';
  const message = (e as { message?: string } | null)?.message ?? String(e);
  if (name === 'ValidationException') return { kind: 'retrieval/invalid-query', message };
  // Permanent (config/permission/quota): must NOT be masked by exact-tier fail-soft. Quota
  // exhaustion is persistent under load, not a transient blip, so it surfaces (Codex full review).
  if (
    name === 'AccessDeniedException' ||
    name === 'ResourceNotFoundException' ||
    name === 'ServiceQuotaExceededException'
  ) {
    return { kind: 'retrieval/permanent', message };
  }
  if (/timeout/i.test(name)) return { kind: 'retrieval/timeout', message };
  // ThrottlingException, InternalServerException, DependencyFailedException, BadGatewayException,
  // network errors, … → transient (safe to fail soft on the exact tier).
  return { kind: 'retrieval/backend-unavailable', message };
}

// Serialises a managed trace event for diagnosis without asserting its internal shape — per the
// glossary TraceEvent is managed-owned; we only surface it (04_domain_model / CONTEXT).
function safeDetail(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

export class BedrockRetrieval implements RetrievalPort {
  // Client is injected so the composition root owns region-pinned wiring (client.ts) and tests
  // pass a mock — keeping this adapter free of live AWS calls (ADR-0013).
  constructor(
    private readonly client: RuntimeClient,
    private readonly config: BedrockRetrievalConfig,
  ) {}

  // Dispatches on mode so Router policy stays independent of the concrete Bedrock API shape.
  async retrieve(query: Query, mode: RetrievalMode): Promise<Result<Evidence, RetrievalError>> {
    return mode === 'agentic' ? this.retrieveAgentic(query) : this.retrieveSimple(query);
  }

  // simple/exact path → `Retrieve` (single-pass hybrid). Returns passages + one pointer citation
  // each (managed citations are index spans; C1), no synthesised answer.
  // Pagination: we deliberately take only the first page — Retrieve returns ranked top-K results
  // and evidence wants the best passages, not the whole corpus, so `nextToken` is not followed.
  // `query.filters` is intentionally NOT mapped: MVP indexes an employee-readable, ACL-free
  // corpus (ADR-0010), so there is no metadata-filter use case yet; wire retrievalConfiguration
  // only when a filtered source lands.
  private async retrieveSimple(query: Query): Promise<Result<Evidence, RetrievalError>> {
    try {
      const out = (await this.client.send(
        new RetrieveCommand({
          knowledgeBaseId: this.config.knowledgeBaseId,
          retrievalQuery: { text: query.text },
        }),
      )) as { retrievalResults?: KnowledgeBaseRetrievalResult[] };
      const passages: Passage[] = (out.retrievalResults ?? []).map((r) => ({
        text: r.content?.text ?? '',
        sourceUri: r.location?.s3Location?.uri ?? r.location?.confluenceLocation?.url,
      }));
      // Retrieve returns evidence, not answer-level citations — build one pointer per passage so
      // the simple/exact paths still satisfy citation integrity (C1) through AnswerPolicy.
      const citations: Citation[] = passages.map((p, i) => ({
        startIndex: 0,
        endIndex: p.text.length,
        passageRef: i,
      }));
      return ok({ passages, citations });
    } catch (e) {
      return err(toRetrievalError(e));
    }
  }

  // agentic path → `AgenticRetrieveStream` with generateResponse=true. The managed loop does the
  // multi-hop reasoning; we collect the synthesised answer + citations + passages from the stream.
  private async retrieveAgentic(query: Query): Promise<Result<Evidence, RetrievalError>> {
    try {
      // Invariant #5: buildAgenticConfig makes it impossible to issue an unbounded agentic call.
      // It THROWS on an out-of-range bound, so it lives inside the try — a misconfiguration must
      // become a typed Result, never escape across the port (invariant #4; Codex H1).
      const cfg = buildAgenticConfig({
        maxAgentIteration: this.config.maxAgentIteration ?? 2,
        foundationModel: this.config.foundationModel,
      });
      const agenticRetrieveConfiguration: AgenticRetrieveConfiguration = {
        maxAgentIteration: cfg.maxAgentIteration,
        foundationModelType: cfg.foundationModel.type, // 'MANAGED' | 'CUSTOM'
        // CUSTOM pins the modelArn (invariant #7); MANAGED carries no model config (AWS picks it).
        ...(cfg.foundationModel.type === 'CUSTOM'
          ? {
              foundationModelConfiguration: {
                type: 'BEDROCK_FOUNDATION_MODEL',
                bedrockFoundationModelConfiguration: {
                  modelConfiguration: { modelArn: cfg.foundationModel.modelArn },
                },
              },
            }
          : {}),
      };
      const out = (await this.client.send(
        new AgenticRetrieveStreamCommand({
          messages: [{ role: 'user', content: { text: query.text } }],
          retrievers: [
            {
              description: 'primary managed knowledge base',
              configuration: { knowledgeBase: { knowledgeBaseId: this.config.knowledgeBaseId } },
            },
          ],
          agenticRetrieveConfiguration,
          // Guardrail BLOCK-only, applied in-call — but ONLY on CUSTOM. Confirmed live 2026-06-23:
          // AgenticRetrieveStream rejects an in-call guardrail on MANAGED ("Guardrail is only
          // supported when foundationModelType is CUSTOM"). On MANAGED the planning LLM is AWS's, so
          // grounding is enforced post-retrieval by AnswerPolicy's ApplyGuardrail instead (the
          // Router runs every agentic answer through AnswerPolicy too) — no path ships ungrounded.
          ...(this.config.guardrail && cfg.foundationModel.type === 'CUSTOM'
            ? {
                policyConfiguration: {
                  bedrockGuardrailConfiguration: {
                    guardrailId: this.config.guardrail.guardrailId,
                    guardrailVersion: this.config.guardrail.guardrailVersion,
                  },
                },
              }
            : {}),
          generateResponse: true, // we want the synthesised answer for grounding + the user
        }),
      )) as { stream?: AsyncIterable<AgenticRetrieveStreamResponseOutput> };
      return await this.collectStream(out.stream);
    } catch (e) {
      return err(toRetrievalError(e));
    }
  }

  // Consumes the event stream into Evidence. Exception members can appear INSIDE the stream
  // union (not just as a thrown error), so they are mapped to RetrievalError too (invariant #4).
  // A missing stream is a malformed response → backend-unavailable, not a silent empty success
  // (Codex M6).
  private async collectStream(
    stream: AsyncIterable<AgenticRetrieveStreamResponseOutput> | undefined,
  ): Promise<Result<Evidence, RetrievalError>> {
    if (!stream) {
      return err({ kind: 'retrieval/backend-unavailable', message: 'agentic stream missing from response' });
    }
    const chunks: string[] = [];
    const trace: TraceEvent[] = [];
    // Accumulate ACROSS result events rather than overwrite, so multi-event/paged streams do not
    // desync passages from citation indices (Codex H5). Citations are resolved per event against
    // the passage offset at the time, mirroring the Router's appendEvidence offsetting.
    // [VERIFY] the multi-event resultIndex base against a live stream once the console is open.
    const passages: Passage[] = [];
    const citations: Citation[] = [];
    let answer = '';
    let step = 0;
    let sawResult = false;
    try {
      for await (const event of stream) {
        const exception =
          event.validationException ??
          event.accessDeniedException ??
          event.resourceNotFoundException ??
          event.throttlingException ??
          event.serviceQuotaExceededException ??
          event.dependencyFailedException ??
          event.badGatewayException ??
          event.conflictException ??
          event.internalServerException;
        if (exception) return err(toRetrievalError(exception));
        if (event.responseEvent?.text) chunks.push(event.responseEvent.text);
        if (event.traceEvent) {
          trace.push({ step: step++, type: 'agentic-trace', detail: safeDetail(event.traceEvent) });
        }
        if (event.result) {
          sawResult = true;
          const offset = passages.length; // passageRef base for THIS event's citations
          for (const r of event.result.results ?? []) {
            // Extract the document source from the managed-KB result metadata (CONFIRMED live
            // 2026-06-23): `_source_uri` is the document's S3/HTTPS URI and `_document_title` its
            // title — so agentic citations are verifiable at the boundary (C1), same as the simple
            // Retrieve path. (`sourceRetriever.identifier` is just the retriever/KB id, not a doc URL.)
            const meta = (r.metadata ?? {}) as Record<string, unknown>;
            const sourceUri = typeof meta._source_uri === 'string' ? meta._source_uri : undefined;
            const title = typeof meta._document_title === 'string' ? meta._document_title : undefined;
            passages.push({
              text: r.content?.text ?? '',
              ...(sourceUri ? { sourceUri } : {}),
              ...(title ? { title } : {}),
            });
          }
          const eventCount = (event.result.results ?? []).length;
          for (const c of event.result.generatedResponse?.citations ?? []) {
            // One Citation per VALID reference (preserve provenance, Codex H4); drop references
            // with a missing/out-of-range resultIndex rather than fabricating passage 0 (C1, H3).
            for (const ref of c.references ?? []) {
              const idx = ref.resultIndex;
              if (idx === undefined || idx < 0 || idx >= eventCount) continue;
              citations.push({ startIndex: c.startIndex ?? 0, endIndex: c.endIndex ?? 0, passageRef: offset + idx });
            }
          }
          if (event.result.generatedResponse?.answer) answer = event.result.generatedResponse.answer;
        }
      }
    } catch (e) {
      return err(toRetrievalError(e));
    }
    // No result event at all means we got nothing usable — surface it, don't return empty ok (M6).
    if (!sawResult) {
      return err({ kind: 'retrieval/backend-unavailable', message: 'agentic stream produced no result event' });
    }
    const generatedAnswer = answer || chunks.join('') || undefined;
    // A synthesised answer with NO supporting passages is ungroundable and uncitable — treat it as
    // malformed evidence rather than letting a permissive grounding adapter ship it (Codex full
    // review, Medium). With passages present, AnswerPolicy still does the grounding check.
    if (generatedAnswer && passages.length === 0) {
      return err({ kind: 'retrieval/backend-unavailable', message: 'agentic answer returned with no supporting passages' });
    }
    return ok({
      passages,
      citations,
      ...(generatedAnswer ? { generatedAnswer } : {}),
      ...(trace.length ? { trace } : {}),
    });
  }
}
