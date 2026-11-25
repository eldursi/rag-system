// The backend half of the /feedback `category` contract (ticket 74, D-154). The client half is
// `frontend/packages/rag-chat-core/test/contract.test.ts`. Both assert their list of wire keys
// against `contracts/query-response.contract.json`, so neither side can move alone.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { FEEDBACK_CATEGORIES } from '../src/modules/ports/feedback-port.js';

const contract = JSON.parse(
  readFileSync(new URL('../contracts/query-response.contract.json', import.meta.url), 'utf8'),
) as { feedbackCategories: string[] };

describe('/feedback category contract (backend side)', () => {
  it('FEEDBACK_CATEGORIES is exactly the contract category set', () => {
    expect([...FEEDBACK_CATEGORIES].sort()).toEqual([...contract.feedbackCategories].sort());
  });

  it('the contract category set is the 4 owner keys, without duplicates', () => {
    expect(contract.feedbackCategories).toEqual(['not-factually-correct', 'outdated', 'missing-source', 'other']);
    expect(new Set(contract.feedbackCategories).size).toBe(contract.feedbackCategories.length);
  });
});
