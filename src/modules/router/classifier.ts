// Classifier module: maps raw Query text to its lane and identifiers without AWS dependencies.
// It stays deliberately deterministic because docs/01 says the simple v1 router should not
// over-build classification ahead of the eval-harness-gated final router scope (ADR-0002).
import type { Identifier, Query, QueryClassification } from '../../core/entities/entities.js';

// Deterministic identifier patterns (docs/01 §7). Kept intentionally small -
// "don't over-engineer the classifier" (docs/01 §7). Each pattern that matches contributes
// one Identifier. NOTE: precise error-code detection needs the catalogue from ticket #8 and
// is deliberately left out of v1 (a bare CODE-1234 is ambiguous with a Jira key by regex).
const IDENTIFIER_PATTERNS: ReadonlyArray<{ kind: Identifier['kind']; re: RegExp }> = [
  { kind: 'jira-key', re: /\b[A-Z][A-Z0-9]+-\d+\b/ }, // PROJ-1234
  { kind: 'feature-flag', re: /\b[a-z0-9]+(?:[._-][a-z0-9]+)*_flag\b/ }, // new_checkout_flag
  { kind: 'route', re: /(?:^|\s)(\/[a-z0-9/_-]+)/ }, // /query, /api/foo
  { kind: 'service-repo', re: /\b[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*\b/ }, // group/repo
];

// Finds deterministic identifiers that semantic retrieval is weak at, so the Router can look
// them up in the exact index.
export function detectIdentifiers(text: string): Identifier[] {
  const found: Identifier[] = [];
  for (const { kind, re } of IDENTIFIER_PATTERNS) {
    const m = text.match(re);
    if (m) found.push({ kind, value: (m[1] ?? m[0]).trim() });
  }
  return found;
}

// Every question takes the answer lane (D-53). Identifiers are still detected because the Router
// runs the exact lookup on them for `related` links; they no longer choose a lane. The patterns
// are loose ("read/write" matches as a repo), which is harmless now: a false match costs one
// lookup that misses, not an ungenerated answer.
export function classify(query: Query): QueryClassification {
  return { tier: 'agentic', mode: 'answer', identifiers: detectIdentifiers(query.text) };
}
