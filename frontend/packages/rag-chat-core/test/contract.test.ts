// The CLIENT half of the /query response contract.
//
// `src/**` (backend) and `frontend/**` are separate npm projects with no build dependency in
// either direction, so a TypeScript type cannot span them. That is why `lane` had been widened to
// `string` here: the union existed on the backend and simply evaporated at the HTTP seam, after
// which whatever arrived was rendered straight into a user-facing badge.
//
// `contracts/query-response.contract.json` is the seam instead. Each side derives its union from
// a runtime constant and asserts that constant against the file, so neither side can move alone.
// The backend half is `tests/fitness/query-response-contract.fitness.test.ts`.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { RAG_LANES, laneLabel } from '../src/types.js';

const contract = JSON.parse(
  readFileSync(new URL('../../../../contracts/query-response.contract.json', import.meta.url), 'utf8'),
) as { lanes: string[] };

describe('/query response contract (client side)', () => {
  it('RAG_LANES is exactly the contract lane set', () => {
    expect([...RAG_LANES].sort()).toEqual([...contract.lanes].sort());
  });

  // The point of narrowing the union was to make the badge exhaustive by construction. If a lane
  // is added to the contract and both sides updated, this fails until someone decides what a
  // colleague should actually READ for it - which is the decision that would otherwise be made by
  // accident, by rendering the raw value.
  it('every real lane has human copy for the badge', () => {
    for (const lane of contract.lanes) {
      const label = laneLabel(lane as (typeof RAG_LANES)[number]);
      expect(label, `no badge copy for lane "${lane}"`).toBeTruthy();
      expect(label, `lane "${lane}" still renders operator vocabulary`).not.toBe(lane);
    }
  });

  // 'unknown' is deliberately not in the contract: it is the client's own "this build does not
  // recognise what the backend sent", and it must hide the badge rather than show a bare word.
  it('an unrecognised lane hides the badge instead of rendering it', () => {
    expect(contract.lanes).not.toContain('unknown');
    expect(laneLabel('unknown')).toBeNull();
  });
});
