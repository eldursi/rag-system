// RetrievalPort contract: the one AWS-free interface every retrieval engine sits behind. See the
// note below the imports for which adapters those are - this header deliberately names none, so it
// cannot drift out of step with it again.
import type { Result } from '../../core/result/result.js';
import type { Evidence, Query, RetrievalMode } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';

// RetrievalPort is the project's one REAL SEAM (ADR-0012), and the only port with two PRODUCTION
// adapters: `BedrockRetrieval` (the legacy managed-KB engine) and `S3VectorsRetrieval` (the
// ADR-0017 target). `compose.ts` selects one per deployment from RETRIEVAL_BACKEND.
//
// (This comment previously named the two adapters as "`Retrieve` (simple/hybrid) and the verified
// agentic runtime operation". ADR-0012 rules those are LANES of a single adapter, selected by
// `mode`, not two adapters - so the port was describing a seam the ADR had already redrawn.)
//
// ---------------------------------------------------------------------------------------------
// CONTRACT: what "no usable evidence" means. An interface is not just a signature, and this is the
// case the two adapters silently disagreed on until 2026-09-24 ([[D-37]]).
//
//   - Answer produced, ZERO supporting passages  -> ok({ passages: [], citations: [] }) with a
//     `rag-no-references` trace event. This is REFUSAL-ELIGIBLE EMPTY EVIDENCE, NOT an error. The
//     upstream service worked; it simply found nothing citable, and C1 forbids shipping an answer
//     whose citations resolve to nothing. `AnswerPolicy` turns it into a graceful refusal.
//     Adapters MUST drop `generatedAnswer` here - keeping it would let `synthesise()` return
//     ungrounded prose.
//   - NEITHER an answer NOR any passages          -> err('retrieval/backend-unavailable'). A
//     response carrying nothing at all is a malformed response, and that IS a backend failure.
//
// The distinction is the difference between a 502 ("we are broken") and an honest refusal ("we
// found nothing to stand behind"). Only one of those is true when the corpus simply lacks the
// answer, and only one of them is safe to tell a colleague.
// ---------------------------------------------------------------------------------------------
//
// `mode` selects the lane. No AWS types cross this boundary; `Query` already carries filters
// and the (MVP-unused) userId, so the signature stays narrow.
export interface RetrievalPort {
  // Retrieves evidence for a query in simple or answer mode, so Router policy is independent
  // of the concrete Bedrock API shape.
  retrieve(query: Query, mode: RetrievalMode): Promise<Result<Evidence, RetrievalError>>;
}
