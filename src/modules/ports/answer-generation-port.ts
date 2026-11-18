// AnswerGenerationPort: the one AWS-free interface every answer-generation engine sits behind
// (ticket 47, D-68). This is the slice ADR-0012 anticipated ("until a slice sets
// generateResponse=false"): generation is its own module, and Evidence no longer carries
// generated text.
import type { Result } from '../../core/result/result.js';
import type { Draft, Query } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';

// The project's one REAL SEAM (ADR-0012). Production adapters, selected in `compose.ts`:
//   - `S3VectorsRetrieval` (src/adapters/bedrock/s3-vectors-retrieval.ts): RetrieveAndGenerate on
//     the S3 Vectors Knowledge Base, the default and the rollback (ADR-0017).
//   - `BedrockRetrieval` (src/adapters/bedrock/bedrock-retrieval.ts): the legacy managed KB,
//     deleted by ticket 25.
//   - The Converse adapter (ticket 16) goes next to them: `Retrieve` through
//     `knowledge-base-retrieval.ts`, optional Rerank as a step inside the adapter (not a port),
//     then Converse. Citation-marker parsing (`parseCitationMarkers`) lives in that adapter,
//     `converse-generation.ts` (D-100); the Answer policy only sees the resulting Draft.
// Every production adapter passes `src/adapters/bedrock/answer-generation-seam.test.ts`.
//
// ---------------------------------------------------------------------------------------------
// CONTRACT: what "no usable evidence" means ([[D-37]]).
//
//   - Answer produced, ZERO supporting passages  -> ok(Draft) with `text: ''`, empty Evidence and
//     a `no-evidence` trace event (D-108). This is REFUSAL-ELIGIBLE, NOT an error: the service
//     worked and found nothing citable, and C1 forbids shipping an answer whose citations resolve
//     to nothing. Adapters MUST drop the text here; the Answer policy then refuses on empty text.
//   - NEITHER an answer NOR any passages          -> err('retrieval/backend-unavailable'). A
//     response carrying nothing at all is malformed, and that IS a backend failure.
//
// The difference is a 502 ("we are broken") against an honest refusal ("we found nothing to stand
// behind").
//
// RETRIEVAL TRACE: one entry per retrieved source the engine exposes, with `cited` set. Scores are
// optional: RetrieveAndGenerate returns only cited references, without scores; `Retrieve` (the
// Converse path) returns every result with its score. No second `Retrieve` call is added for them.
// ---------------------------------------------------------------------------------------------
export interface AnswerGenerationPort {
  generate(query: Query): Promise<Result<Draft, RetrievalError>>;
}
