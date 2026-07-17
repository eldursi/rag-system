// Classifier module: maps raw Query text to the MVP routing tier without AWS dependencies.
// It stays deliberately deterministic because docs/01 says the simple v1 router should not
// over-build classification ahead of the eval-harness-gated final router scope (ADR-0002).
import type { Identifier, Query, QueryClassification } from '../../core/entities/entities.js';

// Deterministic identifier patterns (docs/01 §7 exact tier). Kept intentionally small —
// "don't over-engineer the classifier" (docs/01 §7). Each pattern that matches contributes
// one Identifier. NOTE: precise error-code detection needs the catalogue from ticket #8 and
// is deliberately left out of v1 (a bare CODE-1234 is ambiguous with a Jira key by regex).
const IDENTIFIER_PATTERNS: ReadonlyArray<{ kind: Identifier['kind']; re: RegExp }> = [
  { kind: 'jira-key', re: /\b[A-Z][A-Z0-9]+-\d+\b/ }, // PROJ-1234
  { kind: 'feature-flag', re: /\b[a-z0-9]+(?:[._-][a-z0-9]+)*_flag\b/ }, // new_checkout_flag
  { kind: 'route', re: /(?:^|\s)(\/[a-z0-9/_-]+)/ }, // /query, /api/foo
  { kind: 'service-repo', re: /\b[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*\b/ }, // group/repo
];

// Finds deterministic identifiers that semantic retrieval is weak at, so the Router can use
// the exact tier without spending an agentic call.
export function detectIdentifiers(text: string): Identifier[] {
  const found: Identifier[] = [];
  for (const { kind, re } of IDENTIFIER_PATTERNS) {
    const m = text.match(re);
    if (m) found.push({ kind, value: (m[1] ?? m[0]).trim() });
  }
  return found;
}

// Classifies the query into the documented v1 two-lane scope: identifiers go to exact,
// everything else defaults to agentic until the eval harness proves a simple lane is worth it (ADR-0002).
export function classify(query: Query): QueryClassification {
  const identifiers = detectIdentifiers(query.text);
  if (identifiers.length > 0) {
    return { tier: 'exact', mode: 'simple', identifiers };
  }
  return { tier: 'agentic', mode: 'answer', identifiers };
}
