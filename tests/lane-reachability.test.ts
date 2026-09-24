// `lane` declares four values and can only ever carry two.
//
// `contracts/query-response.contract.json` pins `lanes` as the backend's `Tier` union - 'simple',
// 'exact', 'agentic', 'live' - and both contract tests check that the two sides' unions agree. What
// nothing checked is whether /query can actually EMIT all four. It cannot:
// `classifier.ts` has exactly two returns ('exact' and 'agentic'), and the Router passes
// `classification.tier` through unchanged on every branch, including the fail-soft ones. So
// 'simple' and 'live' are declared-but-unreachable.
//
// That is not a harmless over-declaration, because a consumer reasonably trusts the contract:
// `laneLabel()` in the frontend is a four-arm switch rendering a user-facing badge, and its
// 'simple' -> "Doc search" and 'live' -> "Live Jira" arms are dead. The Backstage plugin's default
// test fixture used `lane: 'simple'`, so its assertions ran against a response shape the backend
// cannot produce - a test proving the UI handles an input it will never receive.
//
// The fix is not to delete the arms. 'simple' and 'live' are real routing concepts in
// docs/04_domain_model.md and CONTEXT.md, the switch's exhaustiveness over the closed union is
// worth keeping, and the Jira live tier is wired in the adapter already - only the classifier does
// not select it. The fix is to say which are reachable and pin it, so that wiring a lane is a
// deliberate act that updates the contract rather than something a consumer has to infer.
//
// Deliberately derived from the classifier's own source rather than a typed-in list: a hand-copied
// set would go stale the moment a lane is wired, which is exactly the event this guard exists for.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { TIERS } from '../src/core/entities/entities.js';
import { classify } from '../src/modules/router/classifier.js';
import type { Query } from '../src/core/entities/entities.js';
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
  it('declares reachableLanes as a strict subset of lanes', () => {
    expect(contract.reachableLanes.length).toBeGreaterThan(0);
    const notDeclared = contract.reachableLanes.filter((l) => !contract.lanes.includes(l));
    expect(notDeclared, 'a reachable lane must also be a declared one').toEqual([]);
    expect(contract.reachableLanes.length).toBeLessThan(contract.lanes.length);
  });

  it('matches every tier the classifier source can return', () => {
    // The load-bearing one. Wire the live lane and this goes red, forcing the contract to be
    // updated in the same change - which is what tells every consumer the lane is now real.
    expect(
      tiersInClassifierSource(),
      'classifier.ts emits a different tier set than contracts/query-response.contract.json ' +
        'declares reachable - update reachableLanes in the same change.',
    ).toEqual([...contract.reachableLanes].sort());
  });

  it('names the unreachable lanes rather than leaving them to be inferred', () => {
    // Stated as its own assertion because this is the fact a UI author needs: these two arms of
    // `laneLabel()` are forward-compatibility, not cases production traffic will exercise.
    const unreachable = contract.lanes.filter((l) => !contract.reachableLanes.includes(l));
    expect(unreachable.sort()).toEqual(['live', 'simple']);
  });

  it('routes real queries only into reachable lanes', () => {
    // Behavioural backstop to the source-reading above: if the regex ever silently matched nothing
    // meaningful, this still exercises the actual classifier.
    const queries = ['what is SRE-204?', 'how do I roll back a deploy?', 'what does AUTH-4031 mean?'];
    const lanes = [...new Set(queries.map((t) => classify({ text: t } as Query).tier))].sort();
    expect(lanes.every((l) => contract.reachableLanes.includes(l))).toBe(true);
    expect(TIERS).toContain(lanes[0]!);
  });
});
