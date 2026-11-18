// S3VectorsRetrieval: the ADR-0017 production AnswerGenerationPort adapter over the classic VECTOR
// Knowledge Base stored on S3 Vectors: one metered `RetrieveAndGenerate` call (single-pass
// retrieve + Haiku answer; the call the Router cost-guards). There is no multi-hop loop on this
// engine - ADR-0017 accepted risk 3. Retrieval settings and the result-to-Passage mapping come
// from the shared Knowledge Base retrieval module (ticket 47, D-68).
//
// Invariants: #1 (eu-west-1 client via client.ts), #2 (AWS types confined here), #4 (no throwing -
// every failure is a RetrievalError in a Result, via the shared retrieval-error-map).
//
// [VERIFY at first dev deploy - docs/11 register items 2/4/5/6]: the exact `eu.` Haiku
// inference-profile ARN (config.modelArn - injected, never invented here), the numberOfResults
// accepted range, and the live citation metadata key names (location-first extraction keeps us safe if keys differ).
import {
  RetrieveAndGenerateCommand,
  type RetrieveAndGenerateCommandOutput,
  type Citation as SdkCitation,
} from '@aws-sdk/client-bedrock-agent-runtime';
import { ok, err, type Result } from '../../core/result/result.js';
import type { Citation, Draft, Passage, Query, TraceEvent } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';
import type { AnswerGenerationPort } from '../../modules/ports/answer-generation-port.js';
import { toRetrievalError } from './retrieval-error-map.js';
import { toPassage, vectorSearchConfiguration, type KnowledgeBaseSettings } from './knowledge-base-retrieval.js';
import type { AwsSendClient } from '../aws-send-client.js';

// Same narrow client surface as BedrockRetrieval: trivially mockable, no live calls in tests.
export type RuntimeClient = AwsSendClient;

// knowledgeBaseId, numberOfResults ("top-k", default 12) and suppressDeprecated (slice 5, default
// ON) come from KnowledgeBaseSettings, so RetrieveAndGenerate and Retrieve filter identically.
export interface S3VectorsRetrievalConfig extends KnowledgeBaseSettings {
  // The generation model for RetrieveAndGenerate - the eu. Haiku inference-profile ARN, proven at
  // the first dev deploy and passed in via env (working agreement: never invent a model ID).
  readonly modelArn: string;
  // Generation prompt for RetrieveAndGenerate (slice 6: "chunk metadata in the model's context").
  // Steers grounded, attributed answers that prefer recent sources. undefined => Bedrock's default
  // prompt. [VERIFY at first deploy]: the $search_results$/$query$ placeholders are honoured and
  // whether $search_results$ exposes chunk metadata (title/date) to the model.
  readonly generationPromptTemplate?: string;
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

export class S3VectorsRetrieval implements AnswerGenerationPort {
  constructor(
    private readonly client: RuntimeClient,
    private readonly config: S3VectorsRetrievalConfig,
  ) {}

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

  // RetrieveAndGenerate - retrieval + Haiku answer in one metered call. The Router cost-guards
  // this call (docs/11 D3/D4).
  async generate(query: Query): Promise<Result<Draft, RetrievalError>> {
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
                vectorSearchConfiguration: vectorSearchConfiguration(this.config),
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
      return this.toDraft(out);
    } catch (e) {
      return err(toRetrievalError(e));
    }
  }

  // Maps the R&G response to a Draft. Two deliberate refusal-eligible cases (docs/11 D5) return
  // an EMPTY Draft rather than an error, so AnswerPolicy issues its standard graceful refusal:
  //  1. an in-call guardrail intervened (guardrailAction) - logged via trace. No in-call guardrail
  //     is attached today (D-49); ticket 15's non-grounding guardrail makes this live again;
  //  2. an answer with ZERO retrieved references ("I don't know"-style output) - uncitable, so it
  //     must refuse rather than ship an unsupported answer (C1/R1).
  // The retrieval trace lists the cited references only, without scores: that is all
  // RetrieveAndGenerate returns.
  private toDraft(out: RetrieveAndGenerateCommandOutput): Result<Draft, RetrievalError> {
    if (out.guardrailAction && out.guardrailAction !== 'NONE') {
      const trace: TraceEvent[] = [
        { step: 0, type: 'guardrail-intervened', detail: String(out.guardrailAction) },
      ];
      return ok(emptyDraft(trace));
    }
    const passages: Passage[] = [];
    const citations: Citation[] = [];
    for (const c of (out.citations ?? []) as SdkCitation[]) {
      const span = c.generatedResponsePart?.textResponsePart?.span;
      for (const ref of c.retrievedReferences ?? []) {
        citations.push({ startIndex: span?.start ?? 0, endIndex: span?.end ?? 0, passageRef: passages.length });
        passages.push(toPassage(ref));
      }
    }
    const text = out.output?.text ?? '';
    if (!text && passages.length === 0) {
      // Neither answer nor evidence: malformed response, not a refusal case.
      return err({ kind: 'retrieval/backend-unavailable', message: 'RetrieveAndGenerate returned no output and no citations' });
    }
    if (passages.length === 0) {
      // Answer with no supporting references is uncitable - refusal-eligible empty Draft (case 2).
      return ok(emptyDraft([{ step: 0, type: 'rag-no-references' }]));
    }
    return ok({
      text,
      evidence: { passages, citations },
      retrievalTrace: passages.map((p) => ({ key: p.key ?? '', cited: true })),
    });
  }
}

function emptyDraft(trace: TraceEvent[]): Draft {
  return { text: '', evidence: { passages: [], citations: [], trace }, retrievalTrace: [] };
}
