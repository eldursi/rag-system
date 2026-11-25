// Pins which lanes /query can emit (D-53): `reachableLanes` in
// `contracts/query-response.contract.json` must equal the tiers `src/modules/router/classifier.ts`
// returns. Today that is 'answer' only. 'live' stays declared, with no adapter behind it (D-47).
// The other lanes stay declared so `laneLabel()` keeps an exhaustive switch; they are not traffic.
// The set is read from the classifier source, not typed in: only the source proves the classifier
// cannot emit a lane. Wiring a lane must update `reachableLanes` in the same change.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { repoPath } from './support/live-docs.js';

const contract = JSON.parse(
  readFileSync(repoPath('contracts/query-response.contract.json'), 'utf8'),
) as { lanes: string[]; reachableLanes: string[] };

/** Every `tier:` literal the classifier can return, read from its source. */
function tiersInClassifierSource(): string[] {
  const src = readFileSync(repoPath('src/modules/router/classifier.ts'), 'utf8');
  const found = [...src.matchAll(/tier:\s*'([a-z]+)'/g)].map((m) => m[1]!);
  expect(found.length, 'no `tier:` literal found - classifier.ts changed shape').toBeGreaterThan(0);
  return [...new Set(found)].sort();
}

describe('the contract distinguishes declared lanes from reachable ones', () => {
  it('matches every tier the classifier source can return', () => {
    // The load-bearing one. Wire the live lane and this goes red, forcing the contract to be
    // updated in the same change - which is what tells every consumer the lane is now real.
    expect(
      tiersInClassifierSource(),
      'classifier.ts emits a different tier set than contracts/query-response.contract.json ' +
        'declares reachable - update reachableLanes in the same change.',
    ).toEqual([...contract.reachableLanes].sort());
  });

  it('names the one reachable lane "answer" (D-155)', () => {
    expect(contract.reachableLanes).toEqual(['answer']);
    expect(contract.lanes).not.toContain('agentic');
  });

  it('names the unreachable lanes rather than leaving them to be inferred', () => {
    // Stated as its own assertion because this is the fact a UI author needs: these two arms of
    // `laneLabel()` are forward-compatibility, not cases production traffic will exercise.
    // 'exact' joined this list with D-53: every question takes the answer lane.
    const unreachable = contract.lanes.filter((l) => !contract.reachableLanes.includes(l));
    expect(unreachable.sort()).toEqual(['exact', 'live', 'simple']);
  });

});
