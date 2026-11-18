// BedrockRetrieval: the legacy production AnswerGenerationPort adapter over the Managed Knowledge
// Base. Legacy: no stack deploys it since D-109 deleted RagStack; deleting this adapter is the
// follow-up D-109 lists under "Not done here". It generates through `AgenticRetrieveStream` only, with
// generateResponse=true; its plain `Retrieve` lane was removed with ticket 47 (D-68). It defaults
// to foundationModelType MANAGED and accepts an optional CUSTOM modelArn when a slice pins one
// (ADR-0004/0006's open measured FM comparison).
//
// AGENTS.md rules honoured: 1 (eu-west-1 client, see client.ts), 3 (AWS types confined to this
// adapter), 4 (no throwing across the boundary - every failure becomes a RetrievalError in a
// Result), 5 (agentic calls ALWAYS bound maxAgentIteration via buildAgenticConfig). AnswerGenerationPort is a real seam (ADR-0012/0017): this adapter and
// S3VectorsRetrieval are its production adapters, selected by RETRIEVAL_BACKEND.
import {
  AgenticRetrieveStreamCommand,
  type AgenticRetrieveStreamResponseOutput,
  type AgenticRetrieveConfiguration,
} from '@aws-sdk/client-bedrock-agent-runtime';
import { ok, err, type Result } from '../../core/result/result.js';
import type { Citation, Draft, Passage, Query, TraceEvent } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';
import type { AnswerGenerationPort } from '../../modules/ports/answer-generation-port.js';
import { buildAgenticConfig, MIN_AGENT_ITERATION, type FoundationModel } from '../../modules/agentic/agentic-config.js';
import { toRetrievalError } from './retrieval-error-map.js';
import { objectKey } from './knowledge-base-retrieval.js';
import type { AwsSendClient } from '../aws-send-client.js';

// Minimal client surface the adapter needs. Narrowing to `send` keeps the adapter trivially
// testable with a fake `{ send }` and avoids depending on the full client class in tests.
export type RuntimeClient = AwsSendClient;

export interface BedrockRetrievalConfig {
  readonly knowledgeBaseId: string;
  // Defaults to MANAGED (ADR-0004/0006). A slice pins a modelArn only once ADR-0004/0006's measured
  // FM comparison picks CUSTOM.
  readonly foundationModel?: FoundationModel;
  // Bounded by buildAgenticConfig (2–3); defaults to the project minimum. Never unbounded (AGENTS.md rule 5).
  readonly maxAgentIteration?: number;
}

// The SDK-error→RetrievalError mapping moved to ./retrieval-error-map.ts, shared with the
// S3VectorsRetrieval adapter so both engines speak one failure vocabulary.

// Serialises a managed trace event for diagnosis without asserting its internal shape - per the
// glossary TraceEvent is managed-owned; we only surface it (04_domain_model / CONTEXT).
function safeDetail(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

export class BedrockRetrieval implements AnswerGenerationPort {
  // Client is injected so the composition root owns region-pinned wiring (client.ts) and tests
  // pass a mock - keeping this adapter free of live AWS calls (ADR-0013).
  constructor(
    private readonly client: RuntimeClient,
    private readonly config: BedrockRetrievalConfig,
  ) {}

  // `AgenticRetrieveStream` with generateResponse=true. The managed loop does the multi-hop
  // reasoning; we collect the synthesised answer + citations + passages from the stream.
  async generate(query: Query): Promise<Result<Draft, RetrievalError>> {
    try {
      // AGENTS.md rule 5: buildAgenticConfig makes it impossible to issue an unbounded agentic call.
      // It THROWS on an out-of-range bound, so it lives inside the try - a misconfiguration must
      // become a typed Result, never escape across the port (AGENTS.md rule 4).
      const cfg = buildAgenticConfig({
        maxAgentIteration: this.config.maxAgentIteration ?? MIN_AGENT_ITERATION,
        foundationModel: this.config.foundationModel,
      });
      const agenticRetrieveConfiguration: AgenticRetrieveConfiguration = {
        maxAgentIteration: cfg.maxAgentIteration,
        foundationModelType: cfg.foundationModel.type, // 'MANAGED' | 'CUSTOM'
        // CUSTOM pins the modelArn (ADR-0004/0006); MANAGED carries no model config (AWS picks it).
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
          // No in-call guardrail (D-49): contextual grounding runs once per answer, in
          // AnswerPolicy's ApplyGuardrail check, on MANAGED and CUSTOM alike.
          generateResponse: true, // we want the synthesised answer for grounding + the user
        }),
      )) as { stream?: AsyncIterable<AgenticRetrieveStreamResponseOutput> };
      return await this.collectStream(out.stream);
    } catch (e) {
      return err(toRetrievalError(e));
    }
  }

  // Consumes the event stream into a Draft. Exception members can appear INSIDE the stream
  // union (not just as a thrown error), so they are mapped to RetrievalError too (AGENTS.md rule 4).
  // A missing stream is a malformed response → backend-unavailable, not a silent empty success.
  private async collectStream(
    stream: AsyncIterable<AgenticRetrieveStreamResponseOutput> | undefined,
  ): Promise<Result<Draft, RetrievalError>> {
    if (!stream) {
      return err({ kind: 'retrieval/backend-unavailable', message: 'agentic stream missing from response' });
    }
    const chunks: string[] = [];
    const trace: TraceEvent[] = [];
    // Accumulate ACROSS result events rather than overwrite, so multi-event/paged streams do not
    // desync passages from citation indices. Citations are resolved per event against
    // the passage offset at the time.
    // [VERIFY] the multi-event resultIndex base against a live stream. No stack deploys this
    // adapter since D-109, so nothing live can settle it before the adapter is deleted.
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
            // title - so agentic citations are verifiable at the boundary (C1).
            // (`sourceRetriever.identifier` is just the retriever/KB id, not a doc URL.)
            const meta = (r.metadata ?? {}) as Record<string, unknown>;
            const sourceUri = typeof meta._source_uri === 'string' ? meta._source_uri : undefined;
            const title = typeof meta._document_title === 'string' ? meta._document_title : undefined;
            passages.push({
              text: r.content?.text ?? '',
              ...(sourceUri ? { sourceUri, key: objectKey(sourceUri) } : {}),
              ...(title ? { title } : {}),
            });
          }
          const eventCount = (event.result.results ?? []).length;
          for (const c of event.result.generatedResponse?.citations ?? []) {
            // One Citation per VALID reference (preserve provenance); drop references
            // with a missing/out-of-range resultIndex rather than fabricating passage 0 (C1).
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
    // No result event at all means we got nothing usable - surface it, don't return empty ok (M6).
    if (!sawResult) {
      return err({ kind: 'retrieval/backend-unavailable', message: 'agentic stream produced no result event' });
    }
    const text = answer || chunks.join('');
    // A synthesised answer with NO supporting passages is ungroundable and uncitable. It is
    // REFUSAL-ELIGIBLE, not a backend failure - see the contract note on `AnswerGenerationPort`,
    // which every engine implements identically ([[D-37]]). Dropping the text is what routes it to
    // the Answer policy's refusal: it refuses on empty text before any grounding call.
    if (passages.length === 0) {
      const noRefs: TraceEvent[] = text ? [...trace, { step: trace.length, type: 'no-evidence' }] : trace;
      return ok({ text: '', evidence: { passages: [], citations: [], ...(noRefs.length ? { trace: noRefs } : {}) }, retrievalTrace: [] });
    }
    // This engine returns every retrieved result, so the trace marks which ones the answer cited.
    const cited = new Set(citations.map((c) => c.passageRef));
    return ok({
      text,
      evidence: { passages, citations, ...(trace.length ? { trace } : {}) },
      retrievalTrace: passages.map((p, i) => ({ key: p.key ?? '', cited: cited.has(i) })),
    });
  }
}
