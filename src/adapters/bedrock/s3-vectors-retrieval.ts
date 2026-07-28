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
// inference-profile ARN (config.modelArn - injected, never invented here), the in-call guardrail
// placement under generationConfiguration, the numberOfResults accepted range, and the live
// citation metadata key names (location-first extraction below keeps us safe if keys differ).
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
  // In-call guardrail (docs/11 D5): applied under generationConfiguration; AnswerPolicy remains the
  // single post-answer grounding gate on every path.
  readonly guardrail?: { readonly guardrailId: string; readonly guardrailVersion: string };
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
}

const DEFAULT_NUMBER_OF_RESULTS = 12;

// Default RetrieveAndGenerate generation prompt (slice 6). Uses ONLY the documented KB placeholders
// $search_results$ (the retrieved chunks) and $query$. Steers the model to answer strictly from the
// sources, attribute facts, prefer recent information, and flag staleness - so answers say WHERE and
// WHEN facts come from. AnswerPolicy still gates grounding after this. Overridable/disable-able via
// the GENERATION_PROMPT_TEMPLATE env var (see compose.ts).
export const DEFAULT_GENERATION_PROMPT_TEMPLATE = [
  'You are a precise assistant answering questions from internal company documentation.',
  '',
  'Answer using ONLY the sources below. If they do not contain the answer, say you do not know',
  'rather than guessing. Attribute key facts to their source. When sources conflict, prefer the',
  'most recently updated one and note when information may be out of date.',
  '',
  'Sources:',
  '$search_results$',
  '',
  'Question: $query$',
  '',
  'Answer:',
].join('\n');

// Resolves the GENERATION_PROMPT_TEMPLATE env value to an effective template (slice 6, Codex Low):
//  - unset / blank      -> the built-in default (attribution + recency)
//  - 'off' (any case, trimmed) -> undefined (Bedrock's own default prompt)
//  - a custom template  -> used as-is, but ONLY if it contains the SDK-required $search_results$
//    placeholder; otherwise we THROW at cold start (fail fast, like a missing MODEL_ARN) rather
//    than ship a template Bedrock will reject on every query.
export function resolveGenerationPromptTemplate(raw: string | undefined): string | undefined {
  // LIVE FINDING (2026-07-28, first RagRetrievalStack deploy): a CUSTOM `promptTemplate` makes
  // RetrieveAndGenerate return citations with EMPTY `retrievedReferences` (Bedrock's default prompt
  // returns them populated). The app requires a citable reference per answer (C1), so a custom
  // template makes EVERY grounded query refuse. Therefore the DEFAULT is now Bedrock's own prompt
  // (undefined) - citations intact. `DEFAULT_GENERATION_PROMPT_TEMPLATE` (attribution/recency) is
  // retained for reference but is NOT wired as the default and must not be used until a
  // citation-preserving template is found. Recency/attribution is already handled by Bedrock's
  // built-in RAG prompt + slice-6 chunk metadata surfaced in passages.
  if (raw === undefined || raw.trim() === '') return undefined; // Bedrock default prompt (citations work)
  if (raw.trim().toLowerCase() === 'off') return undefined;
  if (!raw.includes('$search_results$')) {
    throw new Error("GENERATION_PROMPT_TEMPLATE must contain the $search_results$ placeholder (Bedrock requirement), or be 'off'");
  }
  return raw; // NOTE: opting in currently loses retrievedReferences → refusals (see finding above).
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

  // RetrieveAndGenerate generationConfiguration: merges the in-call guardrail (D5) and the slice-6
  // generation prompt into ONE object. undefined when neither is set (Bedrock defaults apply).
  private generationConfiguration():
    | {
        guardrailConfiguration?: { guardrailId: string; guardrailVersion: string };
        promptTemplate?: { textPromptTemplate: string };
      }
    | undefined {
    const gc: {
      guardrailConfiguration?: { guardrailId: string; guardrailVersion: string };
      promptTemplate?: { textPromptTemplate: string };
    } = {};
    if (this.config.guardrail) {
      gc.guardrailConfiguration = {
        guardrailId: this.config.guardrail.guardrailId,
        guardrailVersion: this.config.guardrail.guardrailVersion,
      };
    }
    if (this.config.generationPromptTemplate) {
      gc.promptTemplate = { textPromptTemplate: this.config.generationPromptTemplate };
    }
    return Object.keys(gc).length > 0 ? gc : undefined;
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
  //  1. the in-call guardrail intervened (guardrailAction) - both layers logged via trace;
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
