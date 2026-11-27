// ExactLookupPort: exact identifier lookup, where semantic search is weak.
import type { Result } from '../../core/result/result.js';
import type { ExactMatch, Identifier } from '../../core/entities/entities.js';
import type { LookupError } from '../../core/errors/errors.js';

export interface ExactLookupPort {
  // Resolves detected identifiers to documents. The Router returns them as `related` links, never
  // as citations.
  lookup(identifiers: readonly Identifier[]): Promise<Result<ExactMatch[], LookupError>>;
}
