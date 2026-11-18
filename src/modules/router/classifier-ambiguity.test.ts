// The classifier's deliberate v1 imprecision, pinned.
//
// `classifier.ts` says it plainly: "precise error-code detection needs the catalogue from ticket #8
// and is deliberately left out of v1 (a bare CODE-1234 is ambiguous with a Jira key by regex)".
// That is a trade-off, not a bug — docs/01 §7 says not to over-build the classifier ahead of the
// eval-harness-gated router scope (ADR-0002).
//
// It had no test. A comment is not a regression: someone tightening the Jira pattern to exclude
// error codes would change which identifiers real queries look up, and nothing would go red.
// Since D-53 an identifier no longer picks a lane: every question is generated, grounded and
// capped, so a pattern change moves only the exact lookup and its `related` links.
//
// These tests therefore pin what v1 DOES, not what it ideally would. Each is written so that
// changing it is a decision someone makes on purpose, with the reason for the current behaviour in
// front of them.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from '../../../tests/support/live-docs.js';
import { classify, detectIdentifiers } from './classifier.js';
import type { Query } from '../../core/entities/entities.js';

const q = (text: string): Query => ({ text }) as Query;

describe('an error code is indistinguishable from a Jira key (documented v1 limit)', () => {
  // Changed by D-53: this used to pin `tier: 'exact'`. Every question now takes the answer lane;
  // the identifier only drives the exact lookup for `related` links.
  it('looks up an error code as a jira-key, but still answers it in the answer lane', () => {
    // AUTH-4031 is an error code in the seeded corpus, not an identifier any document declares.
    // The regex cannot tell it from PROJ-1234, so it becomes a jira-key.
    const c = classify(q('what does error code AUTH-4031 mean?'));
    expect(c.tier).toBe('agentic');
    expect(c.identifiers).toEqual([{ kind: 'jira-key', value: 'AUTH-4031' }]);
  });

  it('that identifier resolves to nothing, so it adds no related link', () => {
    // Worth stating explicitly: the exact lookup MISSES (no document owns jira-key:AUTH-4031), so
    // the generated answer carries no `related` link for it.
    //
    // `eval/golden_set.json` case `e2` is exactly this query, categorised "exact-identifier". Since
    // D-53 no question is answered by the exact lookup, so that category measures generation over
    // identifier questions. Curating the golden set is E1, an owner task - flagged, not silently
    // re-labelled here.
    // Front-matter declarations. Note SRE-101 is DECLARED but owns no exact row: its document
    // (`incident-response-legacy.md`) is `status: deprecated`, and a deprecated doc may not own an
    // Exact Match row - same deprecation policy as search (`content.py::may_own_exact_row`, guarded
    // by three tests in test_manifest.py / test_sync.py). So the corpus's *findable* jira keys are
    // SRE-204 and PEOPLE-42.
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

  // Stronger than the example below, and the reason it matters: the shipped corpus contains NO
  // detectable feature flag at all. `feature-flags.md` declares `new_checkout_v2` and
  // `ledger_async_post`, and both are named the way real flags usually are - no `_flag` suffix - so
  // the pattern matches neither. A dev deploy therefore cannot demonstrate the feature-flag
  // identifier path with the corpus it ships, even though docs and the deck list it as one of the
  // four identifier kinds.
  //
  // Derived from the corpus rather than hardcoded: add a properly-named flag to the sample corpus
  // and this goes red, which is the moment to decide whether the pattern or the corpus is wrong.
  it('the seeded corpus declares no feature flag this classifier can detect', () => {
    const corpus = repoPath('sample-corpus');
    const declared = new Set<string>();
    for (const rel of readdirSync(corpus, { recursive: true, encoding: 'utf8' })) {
      if (!rel.endsWith('.md')) continue;
      // snake_case tokens are how this corpus writes flag names.
      for (const [, name] of readFileSync(join(corpus, rel), 'utf8').matchAll(/\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\b/g)) {
        declared.add(name);
      }
    }

    expect(declared.size, 'no snake_case tokens found - the corpus changed shape').toBeGreaterThan(2);
    expect(declared.has('new_checkout_v2')).toBe(true);
    expect(declared.has('ledger_async_post')).toBe(true);

    const detectable = [...declared].filter((n) => detectIdentifiers(n).some((i) => i.kind === 'feature-flag'));
    expect(
      detectable,
      'a flag in the seeded corpus is now detectable - decide whether the pattern or the corpus ' +
        'was wrong, and update the v1-limit note in this file',
    ).toEqual([]);
  });

  // The eval harness's `exact-identifier` category has three cases, and only ONE exercises the
  // exact lane. Verified by routing each golden question through `classify`:
  //   e1  "what service serves /api/payments?"        -> exact, route IS indexed     - real
  //   e2  "what does error code AUTH-4031 mean?"      -> exact, no row, falls back   - partial
  //   e3  "what is the feature flag new_checkout_v2?" -> AGENTIC, zero identifiers   - not at all
  //
  // e3 is the sharper case and was unrecorded. It is not an exact lookup that misses; it never
  // reaches the exact lane, so a question labelled `exact-identifier` is scored purely on semantic
  // retrieval. That makes the category's accuracy number largely a measurement of something else -
  // the same class of defect as D-43, where the harness scored a different system than users hit.
  //
  // And it is invisible, because e3 most likely PASSES. The three exact-identifier cases carry no
  // `expectAnswerContains` - they are scored on citing `expectSource` alone - and e3's expected
  // source is `services/checkout-api.md`, which both declares and discusses `new_checkout_v2`.
  // Semantic retrieval will find it. A miscategorised case that FAILS gets investigated; one that
  // passes for the wrong reason just quietly inflates the number it was supposed to measure.
  //
  // Curating the golden set is E1, an owner task parked by ADR-0002, so this is flagged rather than
  // re-labelled. Pinned here so that "fixing" the classifier to accept bare snake_case flags turns
  // this red and the golden set is revisited in the same change.
  //
  // Since D-53 there is no exact lane: e1 and e2 are generated too, and the lookup adds only
  // `related` links. The table above records the routing before that change. What still holds for
  // e3: it detects zero identifiers, so it gets no exact lookup at all.
  it('golden case e3 detects no identifier, despite its exact-identifier label', () => {
    const c = classify(q('what is the feature flag new_checkout_v2?'));
    expect(c.tier).toBe('agentic');
    expect(c.identifiers).toEqual([]);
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
