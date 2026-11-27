// Hybrid retrieval on S3 Vectors (D-180). Bedrock Knowledge Bases offer no HYBRID search on an S3
// Vectors store, so this module calls the index itself, on the Converse path (D-100):
//   1. embed the question once with the KB's own embedding model (Titan V2, 1024 dims), so the query
//      vector matches the stored vectors;
//   2. 1 `QueryVectors` call with the vector AND a full-text (BM25) query on `AMAZON_BEDROCK_TEXT`,
//      the chunk text the KB writes. S3 Vectors fuses the 2 rankings with RRF;
//   3. map each vector to the shape of a KB `Retrieve` result and reuse `toPassage`, so citations and
//      links are built exactly as on the semantic path.
// While the full-text field is still BUILDING (after it is added or rebuilt), S3 Vectors rejects a
// full-text query; the module then runs the same query vector-only and marks the result `fallback`,
// which reaches the audit record (no silent degradation, D-53).
//
// AGENTS.md rules: 2 (both ARNs are configuration), 3 (AWS types stay in adapters), 4 (every failure is
// a RetrievalError in a Result).
import { InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { QueryVectorsCommand, type QueryOutputVector, type QueryVectorsCommandInput } from '@aws-sdk/client-s3vectors';
import { ok, err } from '../../core/result/result.js';
import type { Passage } from '../../core/entities/entities.js';
import { errorMessage, type RetrievalError } from '../../core/errors/errors.js';
import { toRetrievalError } from '../bedrock/retrieval-error-map.js';
import { DEFAULT_NUMBER_OF_RESULTS, toPassage, type Retriever, type Retrieved } from '../bedrock/knowledge-base-retrieval.js';
import type { AwsSendClient } from '../aws-send-client.js';

export interface HybridSettings {
  readonly indexArn: string;
  // The KB's embedding model, passed from IngestionStack so the 2 cannot differ (D-180).
  readonly embeddingModelArn: string;
  readonly numberOfResults?: number;
  // Same meaning as on the semantic path (slice 5): drop pages whose metadata file says deprecated. Default ON.
  readonly suppressDeprecated?: boolean;
}

// The KB writes the chunk text into this key on every vector; the index makes it full-text searchable.
export const TEXT_KEY = 'AMAZON_BEDROCK_TEXT';
const KB_METADATA_KEY = 'AMAZON_BEDROCK_METADATA';
// The index dimension. 1 home: infra/constructs/s3-vectors-kb-construct.ts imports it (a one-way door, D-22).
export const EMBEDDING_DIMENSIONS = 1024;
const QUERY_TEXT_LIMIT = 1024; // S3 Vectors: "Query text length per queryTexts entry: Up to 1,024 characters"

// A full-text query on a field that is not ACTIVE is a ValidationException that names the field or its
// state. [VERIFY at the dev deploy]: the exact message; until then the match is deliberately narrow.
const TEXT_FIELD_NOT_READY = /BUILDING|not (yet )?active|text search configuration/i;

export function hybridRetriever(embedder: AwsSendClient, vectors: AwsSendClient, settings: HybridSettings): Retriever {
  return async (query) => {
    try {
      const queryVector = await embed(embedder, settings.embeddingModelArn, query.text);
      const base: QueryVectorsCommandInput = {
        indexArn: settings.indexArn,
        topK: settings.numberOfResults ?? DEFAULT_NUMBER_OF_RESULTS,
        queryVector: { float32: queryVector },
        ...(settings.suppressDeprecated === false ? {} : { filter: { deprecated: { $ne: true } } }),
        returnMetadata: true,
      };
      try {
        const out = await search(vectors, {
          ...base,
          queryTexts: [{ text: query.text.slice(0, QUERY_TEXT_LIMIT), metadataKey: TEXT_KEY }],
          returnScores: true,
        });
        return ok(retrieved(out));
      } catch (e) {
        if (!isTextFieldNotReady(e)) throw e;
        const out = await search(vectors, { ...base, returnDistance: true });
        return ok({ ...retrieved(out), fallback: true });
      }
    } catch (e) {
      return err(toHybridError(e));
    }
  };
}

async function embed(client: AwsSendClient, modelId: string, text: string): Promise<number[]> {
  const out = (await client.send(
    new InvokeModelCommand({
      modelId,
      contentType: 'application/json',
      accept: 'application/json',
      body: new TextEncoder().encode(JSON.stringify({ inputText: text, dimensions: EMBEDDING_DIMENSIONS, normalize: true })),
    }),
  )) as { body?: Uint8Array };
  const parsed = JSON.parse(new TextDecoder().decode(out.body ?? new Uint8Array())) as { embedding?: unknown };
  if (!Array.isArray(parsed.embedding) || parsed.embedding.length !== EMBEDDING_DIMENSIONS) {
    throw Object.assign(new Error('the embedding model returned no 1024-dimension vector'), { name: 'EmbeddingMalformed' });
  }
  return parsed.embedding as number[];
}

async function search(client: AwsSendClient, input: QueryVectorsCommandInput): Promise<QueryOutputVector[]> {
  const out = (await client.send(new QueryVectorsCommand(input))) as { vectors?: QueryOutputVector[] };
  return out.vectors ?? [];
}

function retrieved(vectors: readonly QueryOutputVector[]): Retrieved {
  return { mode: 'hybrid', passages: vectors.map(toHybridPassage) };
}

// A vector -> the content/location/metadata/score shape of a KB result -> toPassage. The KB metadata
// JSON carries the S3 source location; its other fields (the parent text among them) are not read.
function toHybridPassage(vector: QueryOutputVector): Passage {
  const { [TEXT_KEY]: text, [KB_METADATA_KEY]: kbMetadata, ...metadata } = (vector.metadata ?? {}) as Record<string, unknown>;
  const location = sourceLocation(kbMetadata);
  const score = vector.scores?.fused;
  return toPassage({
    content: { text: typeof text === 'string' ? text : '', type: 'TEXT' },
    ...(location ? { location: { type: 'S3', s3Location: { uri: location } } } : {}),
    metadata: metadata as never,
    ...(typeof score === 'number' ? { score } : {}),
  });
}

function sourceLocation(kbMetadata: unknown): string | undefined {
  if (typeof kbMetadata !== 'string') return undefined;
  try {
    const uri = (JSON.parse(kbMetadata) as { source?: { sourceLocation?: unknown } }).source?.sourceLocation;
    return typeof uri === 'string' ? uri : undefined;
  } catch {
    return undefined;
  }
}

function isTextFieldNotReady(e: unknown): boolean {
  return (e as { name?: string } | null)?.name === 'ValidationException' && TEXT_FIELD_NOT_READY.test(errorMessage(e));
}

// S3 Vectors names a missing index `NotFoundException`, which the shared map would call transient.
function toHybridError(e: unknown): RetrievalError {
  if ((e as { name?: string } | null)?.name === 'NotFoundException') return { kind: 'retrieval/permanent', message: errorMessage(e) };
  return toRetrievalError(e);
}
