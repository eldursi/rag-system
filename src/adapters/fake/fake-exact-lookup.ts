// Test double (ADR-0012): returns preset matches, or one synthetic match per identifier.
import { ok, type Result } from '../../core/result/result.js';
import type { ExactMatch, Identifier } from '../../core/entities/entities.js';
import type { LookupError } from '../../core/errors/errors.js';
import type { ExactLookupPort } from '../../modules/ports/exact-lookup-port.js';

export class FakeExactLookup implements ExactLookupPort {
  constructor(private readonly preset: ExactMatch[] = []) {}

  async lookup(identifiers: readonly Identifier[]): Promise<Result<ExactMatch[], LookupError>> {
    if (this.preset.length > 0) return ok(this.preset);
    return ok(
      identifiers.map((id) => ({
        identifier: id,
        passage: { text: `Match for ${id.value}`, title: 'Exact index' },
      })),
    );
  }
}
