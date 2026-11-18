// S3VectorsRetrieval: the ADR-0017 production RetrievalPort adapter over the classic VECTOR
// Knowledge Base stored on S3 Vectors. This is the SECOND production retrieval adapter - with it,
// RetrievalPort becomes a real seam (ADR-0012).
//
// Tier semantics (docs/11 D3, Codex-corrected): mode='simple' → plain `Retrieve` (no generation -
// the exact tier discards generated answers, so paying Haiku there is waste, and only GENERATING
// calls go through the cost guard); mode='answer' → `RetrieveAndGenerate` (single-pass retrieve +
// Haiku answer; the metered call the Router cost-guards). There is no multi-hop loop on this
// engine - ADR-0017 accepted risk 3.
//
// Invariants: #1 (eu-west-1 client via client.ts), #2 (AWS types confined here), #4 (no throwing -
// every failure is a RetrievalError in a Result, via the shared retrieval-error-map).
//
// [VERIFY at first dev deploy - docs/11 register items 2/4/5/6]: the exact `eu.` Haiku
// inference-profile ARN (config.modelArn - injected, never invented here), the numberOfResults
// accepted range, and the live citation metadata key names (location-first extraction below keeps us safe if keys differ).
import {
  RetrieveCommand,
  RetrieveAndGenerateCommand,
  type RetrieveAndGenerateCommandOutput,
  type KnowledgeBaseRetrievalResult,
  type Citation as SdkCitation,
} from '@aws-sdk/client-bedrock-agent-runtime';
import { ok, err, type Result } from '../../core/result/result.js';
import type { Citation, Evidence, Passage, Query, RetrievalMode, TraceEvent } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';
import type { RetrievalPort } from '../../modules/ports/retrieval-port.js';
import { toRetrievalError } from './retrieval-error-map.js';
import type { AwsSendClient } from '../aws-send-client.js';

// Same narrow client surface as BedrockRetrieval: trivially mockable, no live calls in tests.
export type RuntimeClient = AwsSendClient;

export interface S3VectorsRetrievalConfig {
  readonly knowledgeBaseId: string;
  // The generation model for RetrieveAndGenerate - the eu. Haiku inference-profile ARN, proven at
  // the first dev deploy and passed in via env (working agreement: never invent a model ID).
  readonly modelArn: string;
  // Retrieval breadth ("top-k"). Real on this engine (classic KB honours vectorSearchConfiguration,
  // unlike the managed KB which rejects it). Default 12; range [VERIFY expected 1–100].
  readonly numberOfResults?: number;
  // Generation prompt for RetrieveAndGenerate (slice 6: "chunk metadata in the model's context").
  // Steers grounded, attributed answers that prefer recent sources. undefined => Bedrock's default
  // prompt. [VERIFY at first deploy]: the $search_results$/$query$ placeholders are honoured and
  // whether $search_results$ exposes chunk metadata (title/date) to the model.
  readonly generationPromptTemplate?: string;
  // Freshness (slice 5): suppress docs flagged `deprecated:true` in their metadata sidecar so a
  // superseded doc is never retrieved/cited. Default ON. Ingestion emits `deprecated` on EVERY
  // indexed doc, so the notEquals filter keeps live docs (a missing key could be dropped). Kept
  // as an env toggle because the exact S3 Vectors filter shape + boolean-metadata behaviour are a
  // first-deploy [VERIFY] (docs/11 register): if the live filter rejects this, flip it off via env
  // (no code redeploy) and the model still de-emphasises deprecated docs via slice 6's context.
  readonly suppressDeprecated?: boolean;
  // Query decomposition (roadmap R2): break a compound question into sub-queries, retrieve per
  // sub-query, then pool - one of the few accuracy levers we have with no reranker + semantic-only
  // retrieval. It is native `orchestrationConfiguration.queryTransformationConfiguration`, so it's
  // ONE `/query` call (no extra cost-cap unit; only per-call latency + underlying retrieves).
  // Default OFF (env `QUERY_DECOMPOSITION=on`) - it helps compound questions but adds latency and
  // isn't always a win, so the capability ships without changing behaviour until enabled + measured (R5).
  readonly queryDecomposition?: boolean;
  // D-57: sent as textInferenceConfig (temperature without topP). Unset -> Bedrock defaults.
  readonly generationTemperature?: number;
  readonly generationMaxTokens?: number;
}

const DEFAULT_NUMBER_OF_RESULTS = 12;

// GENERATION_PROMPT_TEMPLATE env resolution (slice 6). LIVE FINDING (2026-07-28, first
// RagRetrievalStack deploy): a CUSTOM promptTemplate makes RetrieveAndGenerate return citations with
// EMPTY retrievedReferences (Bedrock's built-in prompt returns them populated). The app requires a
// citable reference per answer (C1), so a custom template makes EVERY grounded query refuse. So the
// DEFAULT is Bedrock's own prompt (undefined) - citations intact; recency/attribution come from
// Bedrock's built-in RAG prompt + the slice-6 chunk metadata surfaced in passages. A custom template
// is still accepted (must contain the SDK-required $search_results$) but currently loses citations -
// do NOT use one until a citation-preserving template is found.
//  - unset / blank / 'off' -> undefined (Bedrock default prompt)
//  - custom -> used as-is if it has $search_results$ and $output_format_instructions$, else THROW at cold start (fail fast)
export function resolveGenerationPromptTemplate(raw: string | undefined): string | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  if (raw.trim().toLowerCase() === 'off') return undefined;
  if (!raw.includes('$search_results$')) {
    throw new Error("GENERATION_PROMPT_TEMPLATE must contain the $search_results$ placeholder (Bedrock requirement), or be 'off'");
  }
  if (!raw.includes('$output_format_instructions$')) {
    throw new Error("GENERATION_PROMPT_TEMPLATE must contain the $output_format_instructions$ placeholder (AWS requires it for Citations), or be 'off'");
  }
  return raw;
}

export class S3VectorsRetrieval implements RetrievalPort {
  constructor(
    private readonly client: RuntimeClient,
    private readonly config: S3VectorsRetrievalConfig,
  ) {}

  async retrieve(query: Query, mode: RetrievalMode): Promise<Result<Evidence, RetrievalError>> {
    return mode === 'answer' ? this.retrieveAndGenerate(query) : this.retrieveSimple(query);
  }

  // Shared vector-search config: top-k plus, unless disabled, the deprecation-suppression filter
  // (slice 5). One builder so simple + agentic paths filter identically.
  private vectorSearchConfiguration(): { numberOfResults: number; filter?: { notEquals: { key: string; value: boolean } } } {
    const numberOfResults = this.config.numberOfResults ?? DEFAULT_NUMBER_OF_RESULTS;
    if (this.config.suppressDeprecated === false) return { numberOfResults };
    return { numberOfResults, filter: { notEquals: { key: 'deprecated', value: true } } };
  }

  // RetrieveAndGenerate generationConfiguration: the slice-6 generation prompt and the D-57
  // textInferenceConfig (temperature without topP, max tokens). undefined when nothing is set
  // (Bedrock defaults apply). No in-call guardrail (D-49): contextual grounding runs once per
  // answer, in AnswerPolicy's ApplyGuardrail check.
  private generationConfiguration():
    | {
        promptTemplate?: { textPromptTemplate: string };
        inferenceConfig?: { textInferenceConfig: { temperature?: number; maxTokens?: number } };
      }
    | undefined {
    const { generationPromptTemplate, generationTemperature, generationMaxTokens } = this.config;
    const text = {
      ...(generationTemperature !== undefined ? { temperature: generationTemperature } : {}),
      ...(generationMaxTokens !== undefined ? { maxTokens: generationMaxTokens } : {}),
    };
    const hasText = Object.keys(text).length > 0;
    if (!generationPromptTemplate && !hasText) return undefined;
    return {
      ...(generationPromptTemplate ? { promptTemplate: { textPromptTemplate: generationPromptTemplate } } : {}),
      ...(hasText ? { inferenceConfig: { textInferenceConfig: text } } : {}),
    };
  }

  // Exact/simple tier: plain Retrieve, no generation (D3). Same pointer-citation shape as the
  // managed adapter so the Router's exact-tier merging works identically across engines.
  private async retrieveSimple(query: Query): Promise<Result<Evidence, RetrievalError>> {
    try {
      const out = (await this.client.send(
        new RetrieveCommand({
          knowledgeBaseId: this.config.knowledgeBaseId,
          retrievalQuery: { text: query.text },
          retrievalConfiguration: {
            vectorSearchConfiguration: this.vectorSearchConfiguration(),
          },
        }),
      )) as { retrievalResults?: KnowledgeBaseRetrievalResult[] };
      const passages: Passage[] = (out.retrievalResults ?? []).map((r) => {
        const meta = (r.metadata ?? {}) as Record<string, unknown>;
        const title = typeof meta.title === 'string' ? meta.title : undefined;
        const modifiedAt = asNumber(meta.modified_at);
        return {
          text: r.content?.text ?? '',
          sourceUri: r.location?.s3Location?.uri ?? asString(meta['x-amz-bedrock-kb-source-uri']) ?? asString(meta.url),
          ...(title ? { title } : {}),
          ...(modifiedAt !== undefined ? { modifiedAt } : {}),
        };
      });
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

  // Standard tier: RetrieveAndGenerate - retrieval + Haiku answer in one metered call. The Router
  // cost-guards this call exactly as it did the agentic call (docs/11 D3/D4).
  private async retrieveAndGenerate(query: Query): Promise<Result<Evidence, RetrievalError>> {
    try {
      const generationConfiguration = this.generationConfiguration();
      const out = (await this.client.send(
        new RetrieveAndGenerateCommand({
          input: { text: query.text },
          retrieveAndGenerateConfiguration: {
            type: 'KNOWLEDGE_BASE',
            knowledgeBaseConfiguration: {
              knowledgeBaseId: this.config.knowledgeBaseId,
              modelArn: this.config.modelArn,
              retrievalConfiguration: {
                vectorSearchConfiguration: this.vectorSearchConfiguration(),
              },
              ...(generationConfiguration ? { generationConfiguration } : {}),
              // R2: native query decomposition (compound question -> sub-queries -> pooled retrieve),
              // when enabled. Off by default so behaviour is unchanged until measured (R5).
              ...(this.config.queryDecomposition
                ? { orchestrationConfiguration: { queryTransformationConfiguration: { type: 'QUERY_DECOMPOSITION' } } }
                : {}),
            },
          },
        }),
      )) as RetrieveAndGenerateCommandOutput;
      return this.toEvidence(out);
    } catch (e) {
      return err(toRetrievalError(e));
    }
  }

  // Maps the R&G response to Evidence. Two deliberate refusal-eligible cases (docs/11 D5) return
  // EMPTY evidence rather than an error, so AnswerPolicy issues its standard graceful refusal:
  //  1. an in-call guardrail intervened (guardrailAction) - logged via trace. No in-call guardrail
  //     is attached today (D-49); ticket 15's non-grounding guardrail makes this live again;
  //  2. an answer with ZERO retrieved references ("I don't know"-style output) - uncitable, so it
  //     must refuse rather than ship an unsupported answer (C1/R1).
  private toEvidence(out: RetrieveAndGenerateCommandOutput): Result<Evidence, RetrievalError> {
    if (out.guardrailAction && out.guardrailAction !== 'NONE') {
      const trace: TraceEvent[] = [
        { step: 0, type: 'guardrail-intervened', detail: String(out.guardrailAction) },
      ];
      return ok({ passages: [], citations: [], trace });
    }
    const passages: Passage[] = [];
    const citations: Citation[] = [];
    for (const c of (out.citations ?? []) as SdkCitation[]) {
      const span = c.generatedResponsePart?.textResponsePart?.span;
      const offset = passages.length;
      let refIndex = 0;
      for (const ref of c.retrievedReferences ?? []) {
        // Location-first (Codex review): `location` is the API-guaranteed source; sidecar metadata
        // keys are the fallback for uri and the only source for title.
        const meta = (ref.metadata ?? {}) as Record<string, unknown>;
        const title = asString(meta.title);
        const modifiedAt = asNumber(meta.modified_at);
        passages.push({
          text: ref.content?.text ?? '',
          sourceUri: ref.location?.s3Location?.uri ?? asString(meta['x-amz-bedrock-kb-source-uri']) ?? asString(meta.url),
          ...(title ? { title } : {}),
          ...(modifiedAt !== undefined ? { modifiedAt } : {}),
        });
        citations.push({
          startIndex: span?.start ?? 0,
          endIndex: span?.end ?? 0,
          passageRef: offset + refIndex,
        });
        refIndex += 1;
      }
    }
    const generatedAnswer = out.output?.text || undefined;
    if (!generatedAnswer && passages.length === 0) {
      // Neither answer nor evidence: malformed response, not a refusal case.
      return err({ kind: 'retrieval/backend-unavailable', message: 'RetrieveAndGenerate returned no output and no citations' });
    }
    if (generatedAnswer && passages.length === 0) {
      // Answer with no supporting references is uncitable - refusal-eligible empty evidence (case 2).
      const trace: TraceEvent[] = [{ step: 0, type: 'rag-no-references' }];
      return ok({ passages: [], citations: [], trace });
    }
    return ok({
      passages,
      citations,
      ...(generatedAnswer ? { generatedAnswer } : {}),
    });
  }
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

// Tolerant numeric coercion for the modified_at metadata: KB metadata may surface a NUMBER as a
// number or a numeric string. Anything non-numeric -> undefined (the field is simply absent).
function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}
