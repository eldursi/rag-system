// FITNESS (author-owned - do not weaken): the backend half of the /query response contract.
//
// `src/**` and `frontend/**` are separate npm projects with no build dependency in either
// direction, so a TypeScript type cannot span them. The client had therefore widened `lane` to
// `string`, throwing the `Tier` union away at the HTTP seam and rendering whatever arrived into a
// user-facing badge. Renaming a tier here would have silently changed that badge with nothing red.
//
// `contracts/query-response.contract.json` is the seam. This asserts the backend's runtime list
// against it; `frontend/packages/rag-chat-core/test/contract.test.ts` asserts the client's. Both
// must agree with the file, so neither side can move alone.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { TIERS } from '../../src/core/entities/entities.js';

const contract = JSON.parse(
  readFileSync(new URL('../../contracts/query-response.contract.json', import.meta.url), 'utf8'),
) as { lanes: string[] };

describe('fitness: /query response contract (backend side)', () => {
  it('Tier is exactly the contract lane set', () => {
    expect([...TIERS].sort()).toEqual([...contract.lanes].sort());
  });

  // Order is not part of the contract, but duplicates and emptiness would make the check vacuous.
  it('the contract lane set is well formed', () => {
    expect(contract.lanes.length).toBeGreaterThan(0);
    expect(new Set(contract.lanes).size).toBe(contract.lanes.length);
  });
});
