// Fitness: the /query response shape is the public contract in contracts/ (D-53, D-75, D-143).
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
import { APP_ERROR_KINDS } from '../../src/core/errors/errors.js';
import { REQUEST_ERROR_KINDS } from '../../src/adapters/serving/lambda-handler.js';
import { RELATED_LINK_FIELDS } from '../../src/modules/router/router.js';
import { INDEX_STATUS_FIELDS } from '../../src/modules/ports/freshness-gate-port.js';
import { GATEWAY_ERROR_KINDS } from '../../infra/constructs/query-api-construct.js';

const contract = JSON.parse(
  readFileSync(new URL('../../contracts/query-response.contract.json', import.meta.url), 'utf8'),
) as { lanes: string[]; errorKinds: string[]; relatedLinkFields: string[]; indexFields: string[] };

describe('fitness: /query response contract (backend side)', () => {
  it('Tier is exactly the contract lane set', () => {
    expect([...TIERS].sort()).toEqual([...contract.lanes].sort());
  });

  // Every producer, because each reaches `body.kind`. The edge kinds were the ones nobody noticed:
  // a request rejected before it reaches the Router is not an AppError, but on the wire it is
  // indistinguishable from one. D-143: API Gateway itself is a producer too - its `THROTTLED`
  // gateway response carries `request/rate-limited` and never reaches the Lambda.
  it('every kind the wire can carry is exactly the contract error-kind set', () => {
    const emitted = [...APP_ERROR_KINDS, ...REQUEST_ERROR_KINDS, ...GATEWAY_ERROR_KINDS];
    expect(emitted.sort()).toEqual([...contract.errorKinds].sort());
  });

  // D-53: an exact-lookup hit the answer does not cite reaches the caller as a `related` link.
  it('a related link carries exactly the contract fields', () => {
    expect([...RELATED_LINK_FIELDS].sort()).toEqual([...contract.relatedLinkFields].sort());
  });

  // D-75: every answer and Refusal carries `index: { updatedAt, stale, partial }`.
  it('the index status carries exactly the contract fields', () => {
    expect([...INDEX_STATUS_FIELDS].sort()).toEqual([...contract.indexFields].sort());
  });

  // Order is not part of the contract, but duplicates and emptiness would make the check vacuous.
  it('the contract lane set is well formed', () => {
    for (const set of [contract.lanes, contract.errorKinds, contract.relatedLinkFields, contract.indexFields]) {
      expect(set.length).toBeGreaterThan(0);
      expect(new Set(set).size).toBe(set.length);
    }
  });
});
