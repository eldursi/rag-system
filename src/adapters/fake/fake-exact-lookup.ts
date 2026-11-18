// FakeExactLookup adapter: simulates the deterministic DynamoDB exact-lookup index. It
// keeps exact-tier router tests AWS-free while preserving identifier-to-evidence semantics.
import { ok, type Result } from '../../core/result/result.js';
import type { ExactMatch, Identifier } from '../../core/entities/entities.js';
import type { LookupError } from '../../core/errors/errors.js';
import type { ExactLookupPort } from '../../modules/ports/exact-lookup-port.js';

// In-memory fake of the DynamoDB exact-lookup index (test double - ADR-0012).
export class FakeExactLookup implements ExactLookupPort {
  // Accepts preset matches so tests can pin exact evidence, while default behavior keeps the
  // lookup usable in broad router tests.
  constructor(private readonly preset: ExactMatch[] = []) {}

  // Resolves identifiers to fake exact matches so tests can check the `related` links (D-53).
  async lookup(identifiers: readonly Identifier[]): Promise<Result<ExactMatch[], LookupError>> {
    if (this.preset.length > 0) return ok(this.preset);
    // Default: synthesise a match per identifier so the lookup is exercisable on fakes.
    return ok(
      identifiers.map((id) => ({
        identifier: id,
        passage: { text: `Match for ${id.value}`, title: 'Exact index' },
      })),
    );
  }
}
