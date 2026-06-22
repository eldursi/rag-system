// RetrievalPort contract: the main backend seam for Managed KB retrieval. It keeps Retrieve
// and the future verified agentic runtime adapter behind one AWS-free interface.
import type { Result } from '../../core/result/result.js';
import type { Evidence, Query, RetrievalMode } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';

// RetrievalPort is the project's one REAL SEAM (ADR-0012): two production adapters will
// implement it — `Retrieve` (simple/hybrid) and the verified agentic runtime operation.
// `mode` selects which. No AWS types cross this boundary; `Query` already carries filters
// and the (MVP-unused) userId, so the signature stays narrow.
export interface RetrievalPort {
  // Retrieves evidence for a query in simple or agentic mode, so Router policy is independent
  // of the concrete Bedrock API shape.
  retrieve(query: Query, mode: RetrievalMode): Promise<Result<Evidence, RetrievalError>>;
}
