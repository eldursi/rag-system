// Classifier: maps the query text to its lane and identifiers. Deterministic regexes, kept small on
// purpose: identifiers only feed the exact lookup for `related` links.
import type { Identifier, Query, QueryClassification } from '../../core/entities/entities.js';

// Each pattern that matches contributes one Identifier. Error codes are left out: a bare CODE-1234
// cannot be told apart from a Jira key by regex.
const IDENTIFIER_PATTERNS: ReadonlyArray<{ kind: Identifier['kind']; re: RegExp }> = [
  { kind: 'jira-key', re: /\b[A-Z][A-Z0-9]+-\d+\b/ }, // PROJ-1234
  { kind: 'feature-flag', re: /\b[a-z0-9]+(?:[._-][a-z0-9]+)*_flag\b/ }, // new_checkout_flag
  { kind: 'route', re: /(?:^|\s)(\/[a-z0-9/_-]+)/ }, // /query, /api/foo
  { kind: 'service-repo', re: /\b[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*\b/ }, // group/repo
];

export function detectIdentifiers(text: string): Identifier[] {
  const found: Identifier[] = [];
  for (const { kind, re } of IDENTIFIER_PATTERNS) {
    const m = text.match(re);
    if (m) found.push({ kind, value: (m[1] ?? m[0]).trim() });
  }
  return found;
}

// Every question takes the answer lane. Loose patterns ("read/write" matches as a repo) are
// harmless: a false match costs one exact lookup that misses.
export function classify(query: Query): QueryClassification {
  return { tier: 'answer', identifiers: detectIdentifiers(query.text) };
}
