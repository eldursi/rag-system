// AnswerGenerationPort: the AWS-free interface every answer-generation engine sits behind.
import type { Result } from '../../core/result/result.js';
import type { Draft, Query } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';

// The project's one real seam (ADR-0012). Production adapters, selected in `compose.ts` by
// GENERATION_PATH:
//   - `ConverseGeneration` (converse-generation.ts), the default: retrieve (hybrid or the KB
//     `Retrieve`), optional Rerank inside the adapter, then Converse. It parses the citation
//     markers; the Answer policy sees only the resulting Draft.
//   - `S3VectorsRetrieval` (s3-vectors-retrieval.ts): RetrieveAndGenerate, the rollback.
// Every production adapter passes `src/adapters/bedrock/answer-generation-seam.test.ts`.
//
// Contract: what "no usable evidence" means (D-37).
//   - An answer with zero supporting passages -> ok(Draft) with `text: ''`, empty Evidence and a
//     `no-evidence` trace event. Refusal-eligible, not an error: the service worked and found
//     nothing citable. Adapters must drop the text; the Answer policy then refuses on empty text.
//   - Neither an answer nor any passages -> err('retrieval/backend-unavailable'). A response that
//     carries nothing at all is malformed, and that is a backend failure.
// The difference is a 502 ("we are broken") against an honest refusal ("we found nothing to stand
// behind").
//
// Retrieval trace: one entry per retrieved source the engine exposes, with `cited` set. Scores are
// optional: RetrieveAndGenerate returns only cited references, without scores; `Retrieve` returns
// every result with its score. No second `Retrieve` call is made for them.
export interface AnswerGenerationPort {
  generate(query: Query): Promise<Result<Draft, RetrievalError>>;
}
