// The backend half of the guardrail block text contract (D-155). The client half is
// `frontend/packages/rag-chat-core/test/contract.test.ts`. Both assert the text against
// `contracts/query-response.contract.json`, because the client picks the "Outside what I can answer"
// title by an exact match of the answer text (the response has no "blocked" field).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { GUARDRAIL_BLOCK_TEXT } from '../src/modules/answering/answer-policy.js';

const contract = JSON.parse(
  readFileSync(new URL('../contracts/query-response.contract.json', import.meta.url), 'utf8'),
) as { guardrailBlockText: string };

describe('guardrail block text contract (backend side)', () => {
  it('GUARDRAIL_BLOCK_TEXT is exactly the contract text', () => {
    expect(GUARDRAIL_BLOCK_TEXT).toBe(contract.guardrailBlockText);
  });

  it('the text is the owner-approved one (D-155)', () => {
    expect(GUARDRAIL_BLOCK_TEXT).toBe("I can't help with this request.");
    expect(contract.guardrailBlockText).toBe("I can't help with this request.");
  });
});
