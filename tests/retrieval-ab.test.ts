// The Gate A report (D-180) counts ranks correctly: a wrong count would pass or fail the gate falsely.
import { describe, it, expect } from 'vitest';
import { rankOf, summarise } from '../scripts/retrieval-ab.js';

describe('retrieval A/B scoring', () => {
  it('ranks the first link that ends with the expected source, 1-based, ignoring a trailing slash', () => {
    expect(rankOf(['https://x/a', 'https://x/spaces/ENG/pages/1/T/', undefined], 'spaces/ENG/pages/1/T')).toBe(2);
    expect(rankOf(['https://x/a'], 'b')).toBeUndefined();
  });

  it('matches on a path boundary: xa/b.md is not a/b.md', () => {
    expect(rankOf(['https://x/xa/b.md', 'https://x/a/b.md'], 'a/b.md')).toBe(2);
  });

  it('counts recall@1, @5 and @12 per category and overall', () => {
    const lines = summarise([
      { category: 'factual', semantic: 1, hybrid: 1 },
      { category: 'factual', semantic: 7, hybrid: 3 },
      { category: 'exact-identifier', hybrid: 12 },
    ]);
    expect(lines).toContain('| factual | 2 | 1 / 1 / 2 | 1 / 2 / 2 |');
    expect(lines).toContain('| exact-identifier | 1 | 0 / 0 / 0 | 0 / 0 / 1 |');
    expect(lines).toContain('| all | 3 | 1 / 1 / 2 | 1 / 2 / 3 |');
  });
});
