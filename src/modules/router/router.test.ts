// Router tests: exercise routing policy on fake adapters so the application contract is
// proven before real AWS adapters exist.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Router, type RouterDeps } from './router.js';
import { AnswerPolicy } from '../answering/answer-policy.js';
import { FakeRetrieval } from '../../adapters/fake/fake-retrieval.js';
import { FakeExactLookup } from '../../adapters/fake/fake-exact-lookup.js';
import { FakeCostGuard } from '../../adapters/fake/fake-cost-guard.js';
import { FakeGrounding } from '../../adapters/fake/fake-grounding.js';
import { FakeLiveData } from '../../adapters/fake/fake-live-data.js';
import { FakeFreshnessGate } from '../../adapters/fake/fake-freshness-gate.js';
import { NoopLiveData } from '../../adapters/jira/noop-live-data.js';
import { ok, err } from '../../core/result/result.js';
import type { RetrievalPort } from '../ports/retrieval-port.js';
import type { ExactLookupPort } from '../ports/exact-lookup-port.js';
import type { CostGuardPort } from '../ports/cost-guard-port.js';

const EXACT_CONTRACT_FIXTURE = JSON.parse(
  readFileSync(new URL('../../../ingestion/tests/fixtures/exact_index_contract.json', import.meta.url), 'utf8'),
) as {
  identifier: { kind: 'route'; value: '/checkout' };
  exact_row: { text: string; title: string; sourceUri: string };
};

// Builds default Router dependencies with override hooks so each test can isolate one branch
// without duplicating the fake graph.
function deps(overrides: Partial<RouterDeps> = {}): RouterDeps {
  return {
    retrieval: new FakeRetrieval(),
    exactLookup: new FakeExactLookup(),
    costGuard: new FakeCostGuard(),
    freshnessGate: new FakeFreshnessGate(),
    answerPolicy: new AnswerPolicy(new FakeGrounding(true)),
    liveData: new FakeLiveData(),
    ...overrides,
  };
}

// Groups Router behavior by externally visible routing outcome, because the module is the
// central policy orchestrator in the architecture.
describe('Router (on fakes)', () => {
  // Verifies the default non-identifier path reaches retrieval and AnswerPolicy, because v1
  // intentionally routes plain questions to agentic mode.
  it('answers an agentic query end-to-end', async () => {
    const router = new Router(deps());
    const res = await router.route({ text: 'How do services depend on each other?' });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refused).toBe(false);
  });

  // Verifies identifier questions avoid the cost guard, because exact lookup should not spend
  // from the org-wide agentic cap.
  it('routes an identifier query through the exact tier without spending the cost cap', async () => {
    // dailyCap=0 would block any agentic call; the exact tier must not touch the cost guard.
    const router = new Router(deps({ costGuard: new FakeCostGuard(0) }));
    const res = await router.route({ text: 'status of PROJ-1234' });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refused).toBe(false);
  });

  it('blocks Exact Match before lookup when an urgent pause is latched', async () => {
    let lookupCalls = 0;
    const exactLookup: ExactLookupPort = { async lookup() { lookupCalls += 1; return ok([]); } };
    const router = new Router(deps({ freshnessGate: new FakeFreshnessGate('paused'), exactLookup }));
    const result = await router.route({ text: 'Explain /checkout' });
    expect(result).toEqual({ ok: false, error: expect.objectContaining({ kind: 'freshness/paused' }) });
    expect(lookupCalls).toBe(0);
  });

  // The freshness gate FAILING is not the same as the gate SAYING no, and only the second had a
  // test of its own. A DynamoDB outage returns `freshness/backend-unavailable`, and the safe
  // reading of "I cannot tell you whether the corpus is current" is the same as "it is not" - the
  // 28-hour rule is fail-closed and has no operator escape hatch (D-27).
  //
  // Mutation-checked: flipping `if (!freshness.ok)` to proceed went red ONLY in
  // handler.test.ts's two "does not leak internal detail to the caller" cases - tests about
  // message redaction, which happen to notice because the caller receives something different.
  // Rewrite those to assert only on redaction, as their names say they do, and answering from an
  // unverifiable corpus would ship silently. This test exists so the behaviour is guarded for its
  // own reason.
  // The two dependency-OUTAGE paths. Both already behaved correctly - a typed error, surfaced, no
  // throw across the boundary (invariant #4) - but deleting either `if (!x.ok) return ...` left the
  // whole suite green, so the behaviour was true by luck rather than by guard.
  //
  // This is the same class as the freshness and grounding gaps found alongside them: every
  // "the dependency SAID NO" path (over-cap, kill-switch, paused, stale, ungrounded) had a
  // purpose-built test, while "the dependency BROKE" paths did not. An outage is precisely when
  // these run, so they are worth pinning.
  it('surfaces a typed error when the exact-lookup backend is down, rather than answering', async () => {
    const exactLookup: ExactLookupPort = {
      async lookup() { return err({ kind: 'lookup/backend-unavailable', message: 'ddb down' }); },
    };
    const result = await new Router(deps({ exactLookup })).route({ text: 'Explain /checkout' });
    expect(result).toEqual({ ok: false, error: expect.objectContaining({ kind: 'lookup/backend-unavailable' }) });
  });

  it('surfaces a typed error when the retrieval backend is down, rather than answering', async () => {
    const retrieval: RetrievalPort = {
      async retrieve() { return err({ kind: 'retrieval/backend-unavailable', message: 'bedrock down' }); },
    };
    const result = await new Router(deps({ retrieval })).route({ text: 'How does checkout work?' });
    expect(result).toEqual({ ok: false, error: expect.objectContaining({ kind: 'retrieval/backend-unavailable' }) });
  });

  it('refuses when the freshness gate itself fails, and starts no paid work', async () => {
    let authorizations = 0;
    let lookupCalls = 0;
    const costGuard: CostGuardPort = { async authorizeAgenticCall() { authorizations += 1; return ok({ decision: 'allowed' }); } };
    const exactLookup: ExactLookupPort = { async lookup() { lookupCalls += 1; return ok([]); } };
    const router = new Router(deps({ freshnessGate: new FakeFreshnessGate('unavailable'), costGuard, exactLookup }));

    // Both lanes: the gate runs before the tier branch, so neither may proceed on an unknown state.
    const agentic = await router.route({ text: 'How does checkout work?' });
    const exact = await router.route({ text: 'Explain /checkout' });

    expect(agentic).toEqual({ ok: false, error: expect.objectContaining({ kind: 'freshness/backend-unavailable' }) });
    expect(exact).toEqual({ ok: false, error: expect.objectContaining({ kind: 'freshness/backend-unavailable' }) });
    expect(authorizations).toBe(0);
    expect(lookupCalls).toBe(0);
  });

  it('blocks generated answering before the cost guard when a source is stale', async () => {
    let authorizations = 0;
    const costGuard: CostGuardPort = { async authorizeAgenticCall() { authorizations += 1; return ok({ decision: 'allowed' }); } };
    const router = new Router(deps({ freshnessGate: new FakeFreshnessGate('stale'), costGuard }));
    const result = await router.route({ text: 'How does checkout work?' });
    expect(result).toEqual({ ok: false, error: expect.objectContaining({ kind: 'freshness/stale-or-unknown' }) });
    expect(authorizations).toBe(0);
  });

  // Verifies exact-path citations are resolvable provenance (snippet present), protecting C1 at
  // the boundary before the real DynamoDB exact-index adapter exists.
  it('returns resolvable non-empty citations for exact matches (C1)', async () => {
    const router = new Router(deps());
    const res = await router.route({ text: 'status of PROJ-1234' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const [citation] = res.value.citations;
      expect(citation).toBeDefined();
      expect(citation.snippet.length).toBeGreaterThan(0); // resolved passage text, not an index
    }
  });

  it('answers a realistic identifier query from supported Python-written exact evidence', async () => {
    const exactLookup: ExactLookupPort = {
      async lookup() {
        return ok([{
          identifier: EXACT_CONTRACT_FIXTURE.identifier,
          passage: {
            text: EXACT_CONTRACT_FIXTURE.exact_row.text,
            title: EXACT_CONTRACT_FIXTURE.exact_row.title,
            sourceUri: EXACT_CONTRACT_FIXTURE.exact_row.sourceUri,
          },
        }]);
      },
    };
    const router = new Router(deps({ exactLookup, liveData: new NoopLiveData() }));

    const res = await router.route({ text: 'Explain /checkout' });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(false);
      expect(res.value.text).toBe(EXACT_CONTRACT_FIXTURE.exact_row.text);
      expect(res.value.citations).toContainEqual(expect.objectContaining({
        snippet: EXACT_CONTRACT_FIXTURE.exact_row.text,
        sourceUri: EXACT_CONTRACT_FIXTURE.exact_row.sourceUri,
      }));
    }
  });

  // Verifies the documented exact path is ExactLookup + Retrieve, and that combining evidence
  // yields one resolved citation per distinct supporting passage.
  it('combines exact lookup evidence with simple retrieval evidence on the exact tier', async () => {
    const router = new Router(
      deps({
        retrieval: new FakeRetrieval({
          passages: [{ text: 'Related runbook passage.', title: 'Runbook' }],
          citations: [{ startIndex: 0, endIndex: 7, passageRef: 0 }],
        }),
        // Isolate the exact+retrieval merge from the live overlay (tested separately).
        liveData: new NoopLiveData(),
      }),
    );
    const res = await router.route({ text: 'status of PROJ-1234' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      // exact passage (1) + retrieval passage (1) → two distinct resolved sources.
      expect(res.value.citations).toHaveLength(2);
      expect(res.value.citations.map((c) => c.snippet)).toContain('Related runbook passage.');
    }
  });

  // Verifies the exact tier fails soft to exact-only evidence when the supplementary simple
  // Retrieve errors, because a deterministic identifier hit must not be lost to a retrieval
  // hiccup (high-accuracy bar) - AND that the degradation is RECORDED on the outcome so it is
  // never silently swallowed (Codex review Findings 2 & 3).
  it('answers from exact evidence and records the degradation when the supplementary retrieve fails', async () => {
    const failingRetrieval: RetrievalPort = {
      async retrieve() {
        return err({ kind: 'retrieval/backend-unavailable', message: 'down' });
      },
    };
    const router = new Router(deps({ retrieval: failingRetrieval }));
    const outcome = await router.routeWithMetadata({ text: 'status of PROJ-1234' });
    expect(outcome.result.ok).toBe(true);
    if (outcome.result.ok) {
      expect(outcome.result.value.refused).toBe(false);
      expect(outcome.result.value.citations.length).toBeGreaterThan(0);
    }
    // The degradation signal must reach the audit log (handler.ts), so assert it on the outcome.
    expect(outcome.degraded).toBe(true);
    expect(outcome.degradationKind).toBe('retrieval/backend-unavailable');
  });

  // Verifies a successful exact path leaves the outcome UN-degraded, so the degradation signal
  // is meaningful (no false positives on the audit log).
  it('does not flag degradation when the supplementary retrieve succeeds', async () => {
    const router = new Router(deps());
    const outcome = await router.routeWithMetadata({ text: 'status of PROJ-1234' });
    expect(outcome.result.ok).toBe(true);
    expect(outcome.degraded).toBeUndefined();
    expect(outcome.degradationKind).toBeUndefined();
  });

  // Verifies a NON-transient supplementary error (invalid-query / permanent) is SURFACED, not
  // masked by degradation - masking would hide a query-shaping or IAM/KB-config bug (Codex H2).
  it('surfaces a non-transient supplementary retrieve error instead of degrading', async () => {
    for (const kind of ['retrieval/invalid-query', 'retrieval/permanent'] as const) {
      const failingRetrieval: RetrievalPort = {
        async retrieve() {
          return err({ kind, message: 'x' });
        },
      };
      const router = new Router(deps({ retrieval: failingRetrieval }));
      const outcome = await router.routeWithMetadata({ text: 'status of PROJ-1234' });
      expect(outcome.result.ok).toBe(false);
      if (!outcome.result.ok) expect(outcome.result.error.kind).toBe(kind);
      expect(outcome.degraded).toBeUndefined(); // surfaced, not degraded
    }
  });

  // Verifies that with NO exact evidence (all identifiers missed) AND a transient supplementary
  // retrieve failure, the Router SURFACES the retrieval error instead of emitting a blank/refusal
  // - there is nothing to fail soft to (Codex review 2026-06-22, H).
  it('surfaces the retrieval error when exact evidence is empty and the supplementary retrieve fails', async () => {
    const emptyExact: ExactLookupPort = { async lookup() { return ok([]); } };
    const failingRetrieval: RetrievalPort = {
      async retrieve() { return err({ kind: 'retrieval/backend-unavailable', message: 'down' }); },
    };
    const router = new Router(deps({ exactLookup: emptyExact, retrieval: failingRetrieval }));
    const outcome = await router.routeWithMetadata({ text: 'status of PROJ-1234' });
    expect(outcome.result.ok).toBe(false);
    if (!outcome.result.ok) expect(outcome.result.error.kind).toBe('retrieval/backend-unavailable');
    expect(outcome.degraded).toBeUndefined(); // surfaced, not degraded
  });

  // Verifies the exact tier merges LIVE Jira status into the evidence for a jira-key query, so a
  // grounded "current status" line ships alongside the indexed docs (ticket #13). Jira changes too
  // fast to index, so this is fetched live and citable through the same AnswerPolicy path.
  it('merges live Jira status into the exact-tier evidence for a jira-key query', async () => {
    const router = new Router(deps());
    const outcome = await router.routeWithMetadata({ text: 'status of PROJ-1234' });
    expect(outcome.result.ok).toBe(true);
    if (outcome.result.ok) {
      const snippets = outcome.result.value.citations.map((c) => c.snippet);
      expect(snippets.some((s) => s.includes('current status'))).toBe(true);
      // The freshest fact must reach the ANSWER TEXT, not just a citation (Codex review High):
      // the live status leads the synthesised answer.
      expect(outcome.result.value.text).toContain('current status');
    }
    expect(outcome.liveDegraded).toBeUndefined(); // healthy fetch -> not degraded
  });

  // Verifies liveDegraded survives even on the SURFACED-error branch (non-transient supplementary
  // retrieve failure) so a concurrent Jira soft-failure stays observable in the audit log - the
  // error path previously dropped it (Codex review Medium).
  it('records liveDegraded even when a non-transient supplementary retrieve error is surfaced', async () => {
    const downJira = new FakeLiveData({ kind: 'live/unavailable', message: 'jira down' });
    const failingRetrieval: RetrievalPort = {
      async retrieve() { return err({ kind: 'retrieval/permanent', message: 'AccessDenied' }); },
    };
    const router = new Router(deps({ liveData: downJira, retrieval: failingRetrieval }));
    const outcome = await router.routeWithMetadata({ text: 'status of PROJ-1234' });
    expect(outcome.result.ok).toBe(false); // surfaced, not degraded-to-answer
    if (!outcome.result.ok) expect(outcome.result.error.kind).toBe('retrieval/permanent');
    expect(outcome.liveDegraded).toBe(true); // Jira soft-failure still observable
    expect(outcome.degraded).toBeUndefined(); // retrieval error is surfaced, not fail-soft
  });

  // Verifies the live overlay is FAIL-SOFT: when Jira is down (LiveData errors) the exact tier
  // still ships a doc-only answer AND records liveDegraded, so the fail-soft is observable in the
  // audit log - never silently swallowed (mirrors the retrieval fail-soft discipline).
  it('answers doc-only and records liveDegraded when the live Jira fetch fails', async () => {
    const downJira = new FakeLiveData({ kind: 'live/unavailable', message: 'jira down' });
    const router = new Router(deps({ liveData: downJira }));
    const outcome = await router.routeWithMetadata({ text: 'status of PROJ-1234' });
    expect(outcome.result.ok).toBe(true);
    if (outcome.result.ok) {
      expect(outcome.result.value.refused).toBe(false);
      expect(outcome.result.value.citations.length).toBeGreaterThan(0); // doc evidence still ships
      const snippets = outcome.result.value.citations.map((c) => c.snippet);
      expect(snippets.some((s) => s.includes('current status'))).toBe(false); // no live line
    }
    expect(outcome.liveDegraded).toBe(true);
  });

  // Verifies a NON-jira-key query never touches the live tier (no wasted Jira call) - the overlay
  // fetches only when a jira-key identifier is present.
  it('does not flag liveDegraded for an agentic (non-identifier) query', async () => {
    const router = new Router(deps({ liveData: new FakeLiveData({ kind: 'live/unavailable', message: 'x' }) }));
    const outcome = await router.routeWithMetadata({ text: 'how does billing work end to end?' });
    expect(outcome.result.ok).toBe(true);
    expect(outcome.liveDegraded).toBeUndefined();
  });

  // Verifies agentic routing honors the cost guard, because B1 requires cap enforcement before
  // expensive retrieval work.
  it('blocks an agentic query with cost/over-cap when the daily cap is exhausted (B1)', async () => {
    const router = new Router(deps({ costGuard: new FakeCostGuard(0) }));
    const res = await router.route({ text: 'how does billing work end to end?' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('cost/over-cap');
  });

  // Verifies a kill-switch block surfaces as cost/kill-switch (not cost/over-cap), so the audit
  // log records the right cause (Codex L5).
  it('maps a kill-switch block to cost/kill-switch', async () => {
    const router = new Router(deps({ costGuard: new FakeCostGuard(2000, true) }));
    const res = await router.route({ text: 'how does billing work end to end?' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('cost/kill-switch');
  });

  // An admission result can be ambiguous at the network boundary. Do not try retrieval after a
  // typed CostGuard failure: the transaction might have committed and blind work would be unpaid.
  it('does not start retrieval after an ambiguous cost-guard failure', async () => {
    let retrievalCalls = 0;
    const unavailable: CostGuardPort = {
      async authorizeAgenticCall() {
        return err({ kind: 'cost/backend-unavailable', message: 'admission outcome unknown' });
      },
    };
    const retrieval: RetrievalPort = {
      async retrieve() {
        retrievalCalls += 1;
        return new FakeRetrieval().retrieve({ text: 'unused' }, 'answer');
      },
    };
    const router = new Router(deps({ costGuard: unavailable, retrieval }));
    const res = await router.route({ text: 'how does billing work end to end?' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('cost/backend-unavailable');
    expect(retrievalCalls).toBe(0);
  });

  // Verifies AnswerPolicy refusal is applied after retrieval, because no answer path should
  // ship ungrounded text.
  it('refuses gracefully on an agentic query when the answer is ungrounded', async () => {
    const router = new Router(deps({ answerPolicy: new AnswerPolicy(new FakeGrounding(false)) }));
    const res = await router.route({ text: 'how does billing work end to end?' });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refused).toBe(true);
  });

  // Each routing execution takes a fresh CostGuard allowance. Transport request-key correlation
  // belongs at the serving boundary and cannot turn this domain call into a replay.
  it('counts successive agentic executions as fresh paid attempts', async () => {
    const router = new Router(deps({ costGuard: new FakeCostGuard(1) }));
    const first = await router.route({ text: 'how does billing work end to end?' });
    const retry = await router.route({ text: 'how does billing work end to end?' });
    expect(first.ok).toBe(true);
    expect(retry.ok).toBe(false);
    if (!retry.ok) expect(retry.error.kind).toBe('cost/over-cap');
  });
});
