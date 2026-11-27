// Fitness (D-53, D-75, D-143): the backend half of the /query and /feedback wire contract in
// contracts/query-response.contract.json. src and frontend share no types, so each side asserts its
// runtime lists against that file; the client half is frontend/packages/rag-chat-core/test/contract.test.ts.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { TIERS } from '../../src/core/entities/entities.js';
import { APP_ERROR_KINDS } from '../../src/core/errors/errors.js';
import { REQUEST_ERROR_KINDS } from '../../src/adapters/serving/lambda-handler.js';
import { RELATED_LINK_FIELDS } from '../../src/modules/router/router.js';
import { INDEX_STATUS_FIELDS } from '../../src/modules/ports/freshness-gate-port.js';
import { GATEWAY_ERROR_KINDS } from '../../infra/constructs/query-api-construct.js';
import { FEEDBACK_CATEGORIES } from '../../src/modules/ports/feedback-port.js';
import { GUARDRAIL_BLOCK_TEXT } from '../../src/modules/answering/answer-policy.js';

const contract = JSON.parse(
  readFileSync(new URL('../../contracts/query-response.contract.json', import.meta.url), 'utf8'),
) as {
  lanes: string[]; errorKinds: string[]; relatedLinkFields: string[]; indexFields: string[];
  feedbackCategories: string[]; guardrailBlockText: string;
};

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

  it('FEEDBACK_CATEGORIES is exactly the contract category set', () => {
    expect([...FEEDBACK_CATEGORIES].sort()).toEqual([...contract.feedbackCategories].sort());
  });

  // The client picks the block title by an exact match of the answer text (D-155).
  it('GUARDRAIL_BLOCK_TEXT is exactly the contract text', () => {
    expect(GUARDRAIL_BLOCK_TEXT).toBe(contract.guardrailBlockText);
  });
});
