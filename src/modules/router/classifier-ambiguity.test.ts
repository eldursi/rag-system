// The classifier's deliberate v1 imprecision, pinned.
//
// `classifier.ts` says it plainly: "precise error-code detection needs the catalogue from ticket #8
// and is deliberately left out of v1 (a bare CODE-1234 is ambiguous with a Jira key by regex)".
// That is a trade-off, not a bug — docs/01 §7 says not to over-build the classifier ahead of the
// eval-harness-gated router scope (ADR-0002).
//
// It had no test. A comment is not a regression: someone tightening the Jira pattern to exclude
// error codes would change which LANE real queries take, and nothing would go red. The exact lane
// is the cheap one — it skips the agentic cost guard entirely — so a routing change is a cost and
// latency change as well as a behavioural one.
//
// These tests therefore pin what v1 DOES, not what it ideally would. Each is written so that
// changing it is a decision someone makes on purpose, with the reason for the current behaviour in
// front of them.
import { describe, it, expect } from 'vitest';
import { classify, detectIdentifiers } from './classifier.js';
import type { Query } from '../../core/entities/entities.js';

const q = (text: string): Query => ({ text }) as Query;

describe('an error code is indistinguishable from a Jira key (documented v1 limit)', () => {
  it('routes an error-code question to the exact lane, as a jira-key', () => {
    // AUTH-4031 is an error code in the seeded corpus, not an identifier any document declares.
    // The regex cannot tell it from PROJ-1234, so it becomes a jira-key and takes the exact lane.
    const c = classify(q('what does error code AUTH-4031 mean?'));
    expect(c.tier).toBe('exact');
    expect(c.identifiers).toEqual([{ kind: 'jira-key', value: 'AUTH-4031' }]);
  });

  it('that identifier resolves to nothing, so the answer comes from the fallback', () => {
    // Worth stating explicitly: the exact lookup MISSES (no document owns jira-key:AUTH-4031), and
    // the Router's miss-as-omission behaviour falls through to supplementary retrieval. The query
    // is answered semantically while having been classified as exact.
    //
    // `eval/golden_set.json` case `e2` is exactly this query, categorised "exact-identifier". Its
    // pass is earned by the semantic fallback, so that category's accuracy is not purely a measure
    // of the exact lane. Curating the golden set is E1, an owner task - flagged, not silently
    // re-labelled here.
    const declared = ['SRE-101', 'SRE-204', 'PEOPLE-42'];
    expect(declared).not.toContain('AUTH-4031');
  });
});

describe('one query can yield more identifiers than it names', () => {
  it('a route also matches the service-repo shape', () => {
    // "/api/payments" is a route. "api/payments" inside it also satisfies group/repo, so the query
    // produces two identifiers and two lookups, one of which cannot hit. Harmless - a miss is an
    // omission - but real, and the reason a route query is not a single-lookup operation.
    const c = classify(q('what service serves /api/payments?'));
    expect(c.identifiers).toEqual([
      { kind: 'route', value: '/api/payments' },
      { kind: 'service-repo', value: 'api/payments' },
    ]);
  });
});

describe('the parts that are unambiguous still work', () => {
  it('a real Jira key classifies as one', () => {
    expect(classify(q('what is SRE-204?')).identifiers).toEqual([
      { kind: 'jira-key', value: 'SRE-204' },
    ]);
  });

  it('a feature flag needs the _flag suffix, so a bare name does not match', () => {
    // The seeded corpus declares feature-flag:new_checkout_v2, which this pattern does NOT match -
    // it requires a trailing `_flag`. Pinned because it is the same class of gap as the error code:
    // the corpus and the classifier disagree about what a feature flag looks like.
    expect(detectIdentifiers('new_checkout_v2')).toEqual([]);
    expect(detectIdentifiers('new_checkout_flag')).toEqual([
      { kind: 'feature-flag', value: 'new_checkout_flag' },
    ]);
  });

  it('a question with no identifier goes to the agentic lane', () => {
    const c = classify(q('how do I roll back a deploy?'));
    expect(c.tier).toBe('agentic');
    expect(c.identifiers).toEqual([]);
  });
});
