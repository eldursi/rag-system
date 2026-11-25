// ExactLookupPort contract: isolates deterministic identifier lookup from retrieval routing,
// preserving exact-string precision where semantic search is intentionally weak.
import type { Result } from '../../core/result/result.js';
import type { ExactMatch, Identifier } from '../../core/entities/entities.js';
import type { LookupError } from '../../core/errors/errors.js';

// External-boundary port (ADR-0012): one production adapter (DynamoDB exact-lookup index)
// plus a fake. Deterministic identifier coverage where semantic/hybrid retrieval is weak.
export interface ExactLookupPort {
  // Resolves detected identifiers to exact matches so the Router can bypass answer-lane spend for
  // deterministic questions and still produce cited evidence.
  lookup(identifiers: readonly Identifier[]): Promise<Result<ExactMatch[], LookupError>>;
}
