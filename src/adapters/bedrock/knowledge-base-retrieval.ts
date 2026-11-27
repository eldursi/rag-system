// Knowledge Base retrieval module (ticket 47, D-68): the in-process module both answer-generation
// adapters on the S3 Vectors Knowledge Base build on. It owns three things, each in one place:
//   - the vector search configuration (top-k and the `deprecated` filter, slice 5);
//   - the mapping from a Knowledge Base result to a Passage, with its object key and, where the API
//     returns one, its score. A `Retrieve` result and a RetrieveAndGenerate cited reference have
//     the same content/location/metadata shape, so one mapping serves both;
//   - the plain `Retrieve` call, the first step of the Converse path (ticket 16).
// It is not a port: nothing varies behind it, so it has no seam of its own. AWS types stay here.
import { RetrieveCommand, type KnowledgeBaseRetrievalResult } from '@aws-sdk/client-bedrock-agent-runtime';
import { ok, err, type Result } from '../../core/result/result.js';
import type { Passage, Query } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';
import { toRetrievalError } from './retrieval-error-map.js';
import type { AwsSendClient } from '../aws-send-client.js';

export interface KnowledgeBaseSettings {
  readonly knowledgeBaseId: string;
  // Retrieval breadth ("top-k"). Default 12; range [VERIFY expected 1–100].
  readonly numberOfResults?: number;
  // Freshness (slice 5): drop documents whose metadata file says `deprecated: true`. Default ON.
  // Ingestion writes `deprecated` on EVERY indexed document, so `notEquals` keeps live ones.
  readonly suppressDeprecated?: boolean;
}

// A Retrieve result or a RetrieveAndGenerate retrieved reference: same fields, score only on the first.
export type KnowledgeBaseResult = Partial<Pick<KnowledgeBaseRetrievalResult, 'content' | 'location' | 'metadata' | 'score'>>;

// Top-k 12 (D-43). The hybrid retriever imports it, so both paths read the same number.
export const DEFAULT_NUMBER_OF_RESULTS = 12;

// One builder, so Retrieve and RetrieveAndGenerate filter identically.
export function vectorSearchConfiguration(
  settings: KnowledgeBaseSettings,
): { numberOfResults: number; filter?: { notEquals: { key: string; value: boolean } } } {
  const numberOfResults = settings.numberOfResults ?? DEFAULT_NUMBER_OF_RESULTS;
  if (settings.suppressDeprecated === false) return { numberOfResults };
  return { numberOfResults, filter: { notEquals: { key: 'deprecated', value: true } } };
}

// The S3 object key of an `s3://bucket/key` URI; any other URI is its own key.
export function objectKey(uri: string): string {
  const match = /^s3:\/\/[^/]+\/(.+)$/.exec(uri);
  return match ? match[1]! : uri;
}

// Two pointers per passage (live defect D2, 2026-11-26):
//   - `sourceUri`, the reader's link: the page URL the exporter writes to the metadata `url`, else the
//     S3 location. The chat links only http(s) (D-119), and the related-links dedupe compares it with
//     the exact row's page URL (D-160).
//   - `key`, the internal id (retrieval trace): the S3 object key from `location`, else the metadata file
//     source URI, else the `url` itself.
export function toPassage(result: KnowledgeBaseResult): Passage {
  const meta = (result.metadata ?? {}) as Record<string, unknown>;
  const location = result.location?.s3Location?.uri ?? asString(meta['x-amz-bedrock-kb-source-uri']);
  const pageUrl = asString(meta.url);
  const sourceUri = pageUrl ?? location;
  const keySource = location ?? pageUrl;
  const title = asString(meta.title);
  const modifiedAt = asNumber(meta.modified_at);
  return {
    text: result.content?.text ?? '',
    ...(sourceUri && keySource ? { sourceUri, key: objectKey(keySource) } : {}),
    ...(title ? { title } : {}),
    ...(modifiedAt !== undefined ? { modifiedAt } : {}),
    ...(typeof result.score === 'number' ? { score: result.score } : {}),
  };
}

// Plain `Retrieve`: every result, ranked, with its score. Only the first page is read: top-k is
// what generation wants. An empty result list is no evidence, not an error.
export async function retrieve(
  client: AwsSendClient,
  settings: KnowledgeBaseSettings,
  query: Query,
): Promise<Result<Passage[], RetrievalError>> {
  try {
    const out = (await client.send(
      new RetrieveCommand({
        knowledgeBaseId: settings.knowledgeBaseId,
        retrievalQuery: { text: query.text },
        retrievalConfiguration: { vectorSearchConfiguration: vectorSearchConfiguration(settings) },
      }),
    )) as { retrievalResults?: KnowledgeBaseRetrievalResult[] };
    return ok((out.retrievalResults ?? []).map(toPassage));
  } catch (e) {
    return err(toRetrievalError(e));
  }
}

// The retrieval step of the Converse path (D-100, D-180). `semantic` is the KB `Retrieve` call below;
// `hybrid` is S3 Vectors `QueryVectors` with a keyword part (src/adapters/s3vectors/hybrid-retrieval.ts).
// `fallback` marks a hybrid request that ran vector-only because the full-text field was not ready.
export type RetrievalMode = 'semantic' | 'hybrid';
export interface Retrieved {
  readonly passages: Passage[];
  readonly mode: RetrievalMode;
  readonly fallback?: true;
}
export type Retriever = (query: Query) => Promise<Result<Retrieved, RetrievalError>>;

export function semanticRetriever(client: AwsSendClient, settings: KnowledgeBaseSettings): Retriever {
  return async (query) => {
    const out = await retrieve(client, settings, query);
    return out.ok ? ok({ passages: out.value, mode: 'semantic' }) : out;
  };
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
