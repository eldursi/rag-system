// ConverseGeneration: the experimental AnswerGenerationPort adapter (ticket 16, D-100), behind
// GENERATION_PATH=converse (default `retrieve-and-generate`, which stays the rollback). Steps:
//   1. `Retrieve` top-k through the shared Knowledge Base retrieval module (D-68);
//   2. optional Rerank (Bedrock Rerank API, eu-central-1: eu-west-1 has none), a step, not a port;
//   3. Converse on the configured `modelArn` with the D-57 settings, the Evidence numbered [1]..[k];
//   4. the Citation contract: every marker must name a numbered passage. An unknown marker, or no
//      valid marker at all, makes the Draft refusal-eligible (empty text, D-37). The Draft's Evidence
//      is the cited subset only, so the Answer policy receives only resolved Evidence.
// The retrieval trace lists EVERY retrieved result with its Retrieve score and `cited`, in Retrieve
// order: the per-question trace the eval runner reads for retrieval recall@k.
//
// AGENTS.md rules: 2 (model ARNs are configuration), 3 (AWS types confined here), 4 (every failure
// is a RetrievalError in a Result, via the shared retrieval-error-map).
import { RerankCommand, type RerankResult } from '@aws-sdk/client-bedrock-agent-runtime';
import { ConverseCommand, type ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import { ok, err, type Result } from '../../core/result/result.js';
import type { Citation, Draft, Passage, Query, TraceEvent } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';
import type { AnswerGenerationPort } from '../../modules/ports/answer-generation-port.js';
import { toRetrievalError } from './retrieval-error-map.js';
import { retrieve, type KnowledgeBaseSettings } from './knowledge-base-retrieval.js';
import type { AwsSendClient } from '../aws-send-client.js';

export interface ConverseGenerationConfig extends KnowledgeBaseSettings {
  // The generation model: an `eu.` inference profile from configuration (D-45), never a model ID in code.
  readonly modelArn: string;
  // D-57: sent as inferenceConfig (temperature without topP). Unset -> Bedrock defaults.
  readonly generationTemperature?: number;
  readonly generationMaxTokens?: number;
}

// The Rerank step: a client in eu-central-1 and the reranker model ARN from configuration.
export interface Reranker {
  readonly client: AwsSendClient;
  readonly modelArn: string;
}

const SYSTEM_PROMPT =
  'You answer questions about internal engineering documentation. Use only the numbered passages ' +
  'you are given. After each statement, cite the passage it comes from with its number in square ' +
  'brackets, one number per bracket, for example [1] or [2][3]. Do not cite a number that is not ' +
  'in the list. If the passages do not answer the question, say so and cite nothing.';

// One parsed Citation-marker answer: the text without markers and one span per valid marker.
export type ParsedMarkers =
  | { readonly kind: 'cited'; readonly text: string; readonly citations: readonly { startIndex: number; endIndex: number; marker: number }[] }
  | { readonly kind: 'unknown-marker'; readonly markers: readonly number[] }
  | { readonly kind: 'no-marker' };

// Whitespace before a marker goes with it, so "Friday. [1]" becomes "Friday.".
const MARKER = /\s*\[(\d+)\]/g;

// The Citation contract. Markers are 1-based numbers of the k passages in the prompt. A marker's
// span is the answer text since the previous marker (adjacent markers share a span).
export function parseCitationMarkers(raw: string, k: number): ParsedMarkers {
  let text = '';
  let last = 0;
  let segmentStart = 0;
  const citations: { startIndex: number; endIndex: number; marker: number }[] = [];
  const unknown: number[] = [];
  for (const m of raw.matchAll(MARKER)) {
    const before = raw.slice(last, m.index);
    if (before.length > 0) {
      segmentStart = text.length;
      text += before;
    }
    last = m.index + m[0].length;
    const marker = Number(m[1]);
    if (marker < 1 || marker > k) unknown.push(marker);
    else citations.push({ startIndex: segmentStart, endIndex: text.length, marker });
  }
  text += raw.slice(last);
  if (unknown.length > 0) return { kind: 'unknown-marker', markers: unknown };
  if (citations.length === 0) return { kind: 'no-marker' };
  return { kind: 'cited', text, citations };
}

export class ConverseGeneration implements AnswerGenerationPort {
  constructor(
    private readonly knowledgeBase: AwsSendClient, // bedrock-agent-runtime, eu-west-1: Retrieve
    private readonly model: AwsSendClient, // bedrock-runtime, eu-west-1: Converse
    private readonly config: ConverseGenerationConfig,
    private readonly reranker?: Reranker,
  ) {}

  async generate(query: Query): Promise<Result<Draft, RetrievalError>> {
    const retrieved = await retrieve(this.knowledgeBase, this.config, query);
    if (!retrieved.ok) return retrieved;
    const passages = retrieved.value;
    // Nothing retrieved: nothing to cite, so no model call (D-37 refusal-eligible).
    if (passages.length === 0) return ok(emptyDraft([{ step: 0, type: 'rag-no-references' }], []));

    try {
      // Prompt order: Retrieve order, or the reranker's order. Each entry keeps its Retrieve index.
      const order = this.reranker ? await this.rerank(query, passages) : passages.map((_, i) => i);
      if (order.length === 0) return err({ kind: 'retrieval/backend-unavailable', message: 'Rerank returned no results' });
      const out = (await this.model.send(
        new ConverseCommand({
          modelId: this.config.modelArn,
          system: [{ text: SYSTEM_PROMPT }],
          messages: [{ role: 'user', content: [{ text: userPrompt(query, order.map((i) => passages[i]!)) }] }],
          ...this.inferenceConfig(),
        }),
      )) as ConverseCommandOutput;
      return this.toDraft(out, passages, order);
    } catch (e) {
      return err(toRetrievalError(e));
    }
  }

  private inferenceConfig(): { inferenceConfig?: { temperature?: number; maxTokens?: number } } {
    const { generationTemperature, generationMaxTokens } = this.config;
    const settings = {
      ...(generationTemperature !== undefined ? { temperature: generationTemperature } : {}),
      ...(generationMaxTokens !== undefined ? { maxTokens: generationMaxTokens } : {}),
    };
    return Object.keys(settings).length > 0 ? { inferenceConfig: settings } : {};
  }

  // Bedrock Rerank over the retrieved texts; returns Retrieve indexes, most relevant first. A failed
  // or empty Rerank fails the query: no path degrades silently (D-53).
  private async rerank(query: Query, passages: readonly Passage[]): Promise<number[]> {
    const reranker = this.reranker!;
    const out = (await reranker.client.send(
      new RerankCommand({
        queries: [{ type: 'TEXT', textQuery: { text: query.text } }],
        sources: passages.map((p) => ({ type: 'INLINE', inlineDocumentSource: { type: 'TEXT', textDocument: { text: p.text } } })),
        rerankingConfiguration: {
          type: 'BEDROCK_RERANKING_MODEL',
          bedrockRerankingConfiguration: { modelConfiguration: { modelArn: reranker.modelArn }, numberOfResults: passages.length },
        },
      }),
    )) as { results?: RerankResult[] };
    return (out.results ?? []).map((r) => r.index).filter((i): i is number => i !== undefined && i >= 0 && i < passages.length);
  }

  private toDraft(out: ConverseCommandOutput, passages: readonly Passage[], order: readonly number[]): Result<Draft, RetrievalError> {
    const raw = (out.output?.message?.content ?? []).map((block) => ('text' in block ? block.text ?? '' : '')).join('');
    if (raw.trim() === '') {
      // Evidence but no answer at all: a malformed response, a backend failure (D-37).
      return err({ kind: 'retrieval/backend-unavailable', message: 'Converse returned no answer text' });
    }
    const parsed = parseCitationMarkers(raw, order.length);
    if (parsed.kind === 'unknown-marker') {
      return ok(emptyDraft([{ step: 0, type: 'converse-unknown-marker', detail: parsed.markers.join(',') }], trace(passages, new Set())));
    }
    if (parsed.kind === 'no-marker') return ok(emptyDraft([{ step: 0, type: 'rag-no-references' }], trace(passages, new Set())));

    // Evidence = the cited passages, in order of first citation; trace = every retrieved result.
    const cited: number[] = []; // Retrieve indexes
    const citations: Citation[] = parsed.citations.map(({ startIndex, endIndex, marker }) => {
      const retrieveIndex = order[marker - 1]!;
      if (!cited.includes(retrieveIndex)) cited.push(retrieveIndex);
      return { startIndex, endIndex, passageRef: cited.indexOf(retrieveIndex) };
    });
    return ok({
      text: parsed.text,
      evidence: { passages: cited.map((i) => passages[i]!), citations },
      retrievalTrace: trace(passages, new Set(cited)),
    });
  }
}

function userPrompt(query: Query, numbered: readonly Passage[]): string {
  const list = numbered
    .map((p, i) => `[${i + 1}]${p.title ? ` ${p.title}` : ''}\n${p.text}`)
    .join('\n\n');
  return `Passages:\n\n${list}\n\nQuestion: ${query.text}`;
}

function trace(passages: readonly Passage[], cited: ReadonlySet<number>): Draft['retrievalTrace'] {
  return passages.map((p, i) => ({ key: p.key ?? '', ...(p.score !== undefined ? { score: p.score } : {}), cited: cited.has(i) }));
}

function emptyDraft(events: TraceEvent[], retrievalTrace: Draft['retrievalTrace']): Draft {
  return { text: '', evidence: { passages: [], citations: [], trace: events }, retrievalTrace };
}
