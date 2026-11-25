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
import {
  FEEDBACK_CATEGORIES,
  GUARDRAIL_BLOCK_TEXT,
  RAG_BACKEND_ERROR_KINDS,
  RAG_INDEX_FIELDS,
  RAG_LANES,
  RAG_RELATED_LINK_FIELDS,
  errorTitle,
  errorTone,
  feedbackCategoryLabel,
  laneLabel,
} from '../src/types.js';

const contract = JSON.parse(
  readFileSync(new URL('../../../../contracts/query-response.contract.json', import.meta.url), 'utf8'),
) as {
  lanes: string[];
  errorKinds: string[];
  relatedLinkFields: string[];
  indexFields: string[];
  feedbackCategories: string[];
  guardrailBlockText: string;
};

// Ticket 74 (D-154): the optional category on a thumbs-down. The wire carries the key; the UI shows the label.
describe('/feedback category contract (client side)', () => {
  it('FEEDBACK_CATEGORIES is exactly the contract category set', () => {
    expect([...FEEDBACK_CATEGORIES].sort()).toEqual([...contract.feedbackCategories].sort());
  });

  it('every category key has its owner-approved label', () => {
    expect(contract.feedbackCategories.map((key) => feedbackCategoryLabel(key as (typeof FEEDBACK_CATEGORIES)[number]))).toEqual([
      'Not factually correct',
      'Outdated',
      'Missing source',
      'Other',
    ]);
  });
});

// D-155: a guardrail block is a refusal whose answer is this exact text; the view-model keys its title on it.
describe('guardrail block text contract (client side)', () => {
  it('GUARDRAIL_BLOCK_TEXT is exactly the contract text', () => {
    expect(GUARDRAIL_BLOCK_TEXT).toBe(contract.guardrailBlockText);
  });

  it('the text is the owner-approved one (D-155)', () => {
    expect(GUARDRAIL_BLOCK_TEXT).toBe("I can't help with this request.");
    expect(contract.guardrailBlockText).toBe("I can't help with this request.");
  });
});

describe('/query related-link contract (client side)', () => {
  it('RAG_RELATED_LINK_FIELDS is exactly the contract related-link fields', () => {
    expect([...RAG_RELATED_LINK_FIELDS].sort()).toEqual([...contract.relatedLinkFields].sort());
  });
});

// D-75: every answer and Refusal carries `index: { updatedAt, stale, partial }`.
describe('/query index contract (client side)', () => {
  it('RAG_INDEX_FIELDS is exactly the contract index fields', () => {
    expect([...RAG_INDEX_FIELDS].sort()).toEqual([...contract.indexFields].sort());
  });
});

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

  // D-155: the one reachable lane is named `answer` (the glossary's "Answer lane"), and its badge
  // copy says so. `agentic` is gone from the contract with no compatibility value.
  it('names the reachable lane "answer" and labels it "Answer"', () => {
    expect(contract.lanes).toContain('answer');
    expect(contract.lanes).not.toContain('agentic');
    expect(laneLabel('answer')).toBe('Answer');
  });

  // 'unknown' is deliberately not in the contract: it is the client's own "this build does not
  // recognise what the backend sent", and it must hide the badge rather than show a bare word.
  it('an unrecognised lane hides the badge instead of rendering it', () => {
    expect(contract.lanes).not.toContain('unknown');
    expect(laneLabel('unknown')).toBeNull();
  });
});

describe('/query error-kind contract (client side)', () => {
  it('RAG_BACKEND_ERROR_KINDS is exactly the contract error-kind set', () => {
    expect([...RAG_BACKEND_ERROR_KINDS].sort()).toEqual([...contract.errorKinds].sort());
  });

  // The reason for narrowing `kind` at all. Nothing in the UI read it or the status code, so a
  // cap exhausted, answering paused and the backend being down were indistinguishable - the two
  // most likely production failures given identical treatment.
  it('the failures a user is most likely to hit read differently', () => {
    expect(errorTone('cost/over-cap')).toBe('budget');
    expect(errorTone('freshness/paused')).toBe('paused');
    expect(errorTone('retrieval/permanent')).toBe('broken');
    const titles = new Set([
      errorTitle('cost/over-cap'),
      errorTitle('freshness/paused'),
      errorTitle('retrieval/permanent'),
    ]);
    expect(titles.size, 'three different situations need three different headings').toBe(3);
  });

  // D-143 (review row UI-1): a rate limit or a full service is temporary. Its heading must not say
  // the service is broken, and it is not the daily cap either.
  it('a busy service reads as temporary, not as broken and not as the daily cap', () => {
    expect(contract.errorKinds).toContain('request/rate-limited');
    expect(errorTone('request/rate-limited')).toBe('paused');
    expect(errorTitle('request/rate-limited')).toBe('Ask the docs is busy');
    expect(errorTone('cost/over-cap')).toBe('budget');
    expect(errorTone('cost/kill-switch')).toBe('paused');
    expect(errorTitle('cost/kill-switch')).toBe('Service paused');
    expect(errorTitle('cost/over-cap')).toBe('Daily limit reached');
  });

  // Exhaustiveness is enforced by the compiler, but only for kinds the compiler knows about.
  // This catches the other direction: a kind added to the contract and to the union, then given
  // no thought at all beyond satisfying the switch.
  it('every contract kind has a tone and a heading', () => {
    for (const kind of contract.errorKinds) {
      const k = kind as (typeof RAG_BACKEND_ERROR_KINDS)[number];
      expect(errorTone(k), `no tone for "${kind}"`).toBeTruthy();
      expect(errorTitle(k), `no heading for "${kind}"`).toBeTruthy();
    }
  });

  // An unrecognised kind must degrade to 'broken', not throw: the backend may ship a new kind
  // before this client is redeployed.
  it('an unrecognised kind degrades instead of throwing', () => {
    expect(contract.errorKinds).not.toContain('unknown_error');
    expect(errorTone('unknown_error')).toBe('broken');
  });
});
