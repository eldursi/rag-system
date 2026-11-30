// What the generation implementation and the hybrid retriever share. It owns 2 things, each in one place:
//   - the `Retriever` type and the default top-k;
//   - the mapping from a result in the Knowledge Base shape to a Passage, with its object key and, where
//     there is one, its score. The hybrid retriever builds that shape from an S3 Vectors hit.
// It is not an interface: nothing varies behind it.
import type { KnowledgeBaseRetrievalResult } from '@aws-sdk/client-bedrock-agent-runtime';
import type { Result } from '../../core/result/result.js';
import type { Passage, Question } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';

// The fields of a Knowledge Base result, as the hybrid retriever builds them.
export type KnowledgeBaseResult = Partial<Pick<KnowledgeBaseRetrievalResult, 'content' | 'location' | 'metadata' | 'score'>>;

// Default top-k, read by the hybrid retriever.
export const DEFAULT_NUMBER_OF_RESULTS = 12;

// The S3 object key of an `s3://bucket/key` URI; any other URI is its own key.
export function objectKey(uri: string): string {
  const match = /^s3:\/\/[^/]+\/(.+)$/.exec(uri);
  return match ? match[1]! : uri;
}

// Two pointers per passage:
//   - `sourceUri`, the reader's link: the page URL the exporter writes to the metadata `url`, else the
//     S3 location. The chat links only http(s), and the related-links dedupe compares it with the
//     exact row's page URL.
//   - `key`, the internal id (retrieved-sources list): the S3 object key from `location`, else the metadata file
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

// The retrieval step of the Converse path: the hybrid retriever (src/implementations/s3vectors/hybrid-retrieval.ts).
// `fallback` marks a request that ran vector-only because the full-text field was not ready.
export interface Retrieved {
  readonly passages: Passage[];
  readonly fallback?: true;
}
export type Retriever = (question: Question) => Promise<Result<Retrieved, RetrievalError>>;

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
