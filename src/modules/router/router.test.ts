// Router tests: exercise routing policy on fake adapters so the application contract is
// proven before real AWS adapters exist.
import { describe, it, expect } from 'vitest';
import { Router, type RouterDeps } from './router.js';
import { AnswerPolicy } from '../answering/answer-policy.js';
import { FakeRetrieval } from '../../adapters/fake/fake-retrieval.js';
import { FakeExactLookup } from '../../adapters/fake/fake-exact-lookup.js';
import { FakeCostGuard } from '../../adapters/fake/fake-cost-guard.js';
import { FakeGrounding } from '../../adapters/fake/fake-grounding.js';
import { ok, err } from '../../core/result/result.js';
import type { RetrievalPort } from '../ports/retrieval-port.js';
import type { ExactLookupPort } from '../ports/exact-lookup-port.js';
import type { CostGuardPort } from '../ports/cost-guard-port.js';

// Builds default Router dependencies with override hooks so each test can isolate one branch
// without duplicating the fake graph.
function deps(overrides: Partial<RouterDeps> = {}): RouterDeps {
  return {
    retrieval: new FakeRetrieval(),
    exactLookup: new FakeExactLookup(),
    costGuard: new FakeCostGuard(),
    answerPolicy: new AnswerPolicy(new FakeGrounding(true)),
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
    const res = await router.route({ text: 'How do services depend on each other?' }, 'k1');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refused).toBe(false);
  });

  // Verifies identifier questions avoid the cost guard, because exact lookup should not spend
  // from the org-wide agentic cap.
  it('routes an identifier query through the exact tier without spending the cost cap', async () => {
    // dailyCap=0 would block any agentic call; the exact tier must not touch the cost guard.
    const router = new Router(deps({ costGuard: new FakeCostGuard(0) }));
    const res = await router.route({ text: 'status of PROJ-1234' }, 'k2');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refused).toBe(false);
  });

  // Verifies exact-path citations are resolvable provenance (snippet present), protecting C1 at
  // the boundary before the real DynamoDB exact-index adapter exists.
  it('returns resolvable non-empty citations for exact matches (C1)', async () => {
    const router = new Router(deps());
    const res = await router.route({ text: 'status of PROJ-1234' }, 'k2-citations');
    expect(res.ok).toBe(true);
    if (res.ok) {
      const [citation] = res.value.citations;
      expect(citation).toBeDefined();
      expect(citation.snippet.length).toBeGreaterThan(0); // resolved passage text, not an index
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
      }),
    );
    const res = await router.route({ text: 'status of PROJ-1234' }, 'k2-combined');
    expect(res.ok).toBe(true);
    if (res.ok) {
      // exact passage (1) + retrieval passage (1) → two distinct resolved sources.
      expect(res.value.citations).toHaveLength(2);
      expect(res.value.citations.map((c) => c.snippet)).toContain('Related runbook passage.');
    }
  });

  // Verifies the exact tier fails soft to exact-only evidence when the supplementary simple
  // Retrieve errors, because a deterministic identifier hit must not be lost to a retrieval
  // hiccup (high-accuracy bar) — AND that the degradation is RECORDED on the outcome so it is
  // never silently swallowed (Codex review Findings 2 & 3).
  it('answers from exact evidence and records the degradation when the supplementary retrieve fails', async () => {
    const failingRetrieval: RetrievalPort = {
      async retrieve() {
        return err({ kind: 'retrieval/backend-unavailable', message: 'down' });
      },
    };
    const router = new Router(deps({ retrieval: failingRetrieval }));
    const outcome = await router.routeWithMetadata({ text: 'status of PROJ-1234' }, 'k-failsoft');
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
    const outcome = await router.routeWithMetadata({ text: 'status of PROJ-1234' }, 'k-nodeg');
    expect(outcome.result.ok).toBe(true);
    expect(outcome.degraded).toBeUndefined();
    expect(outcome.degradationKind).toBeUndefined();
  });

  // Verifies a NON-transient supplementary error (invalid-query / permanent) is SURFACED, not
  // masked by degradation — masking would hide a query-shaping or IAM/KB-config bug (Codex H2).
  it('surfaces a non-transient supplementary retrieve error instead of degrading', async () => {
    for (const kind of ['retrieval/invalid-query', 'retrieval/permanent'] as const) {
      const failingRetrieval: RetrievalPort = {
        async retrieve() {
          return err({ kind, message: 'x' });
        },
      };
      const router = new Router(deps({ retrieval: failingRetrieval }));
      const outcome = await router.routeWithMetadata({ text: 'status of PROJ-1234' }, `k-${kind}`);
      expect(outcome.result.ok).toBe(false);
      if (!outcome.result.ok) expect(outcome.result.error.kind).toBe(kind);
      expect(outcome.degraded).toBeUndefined(); // surfaced, not degraded
    }
  });

  // Verifies that with NO exact evidence (all identifiers missed) AND a transient supplementary
  // retrieve failure, the Router SURFACES the retrieval error instead of emitting a blank/refusal
  // — there is nothing to fail soft to (Codex review 2026-06-22, H).
  it('surfaces the retrieval error when exact evidence is empty and the supplementary retrieve fails', async () => {
    const emptyExact: ExactLookupPort = { async lookup() { return ok([]); } };
    const failingRetrieval: RetrievalPort = {
      async retrieve() { return err({ kind: 'retrieval/backend-unavailable', message: 'down' }); },
    };
    const router = new Router(deps({ exactLookup: emptyExact, retrieval: failingRetrieval }));
    const outcome = await router.routeWithMetadata({ text: 'status of PROJ-1234' }, 'k-empty');
    expect(outcome.result.ok).toBe(false);
    if (!outcome.result.ok) expect(outcome.result.error.kind).toBe('retrieval/backend-unavailable');
    expect(outcome.degraded).toBeUndefined(); // surfaced, not degraded
  });

  // Verifies agentic routing honors the cost guard, because B1 requires cap enforcement before
  // expensive retrieval work.
  it('blocks an agentic query with cost/over-cap when the daily cap is exhausted (B1)', async () => {
    const router = new Router(deps({ costGuard: new FakeCostGuard(0) }));
    const res = await router.route({ text: 'how does billing work end to end?' }, 'k3');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('cost/over-cap');
  });

  // Verifies a kill-switch block surfaces as cost/kill-switch (not cost/over-cap), so the audit
  // log records the right cause (Codex L5).
  it('maps a kill-switch block to cost/kill-switch', async () => {
    const router = new Router(deps({ costGuard: new FakeCostGuard(2000, true) }));
    const res = await router.route({ text: 'how does billing work end to end?' }, 'k-kill');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('cost/kill-switch');
  });

  // Verifies AnswerPolicy refusal is applied after retrieval, because no answer path should
  // ship ungrounded text.
  it('refuses gracefully on an agentic query when the answer is ungrounded', async () => {
    const router = new Router(deps({ answerPolicy: new AnswerPolicy(new FakeGrounding(false)) }));
    const res = await router.route({ text: 'how does billing work end to end?' }, 'k4');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refused).toBe(true);
  });

  // H2 (cap-bypass guard): the cost-guard key must be bound to the query CONTENT, so reusing one
  // client idempotency key across DIFFERENT queries does NOT dedupe (each is counted), while a
  // true retry (same key + same query) still dedupes.
  it('binds the cost-guard idempotency key to the query content', async () => {
    const keys: string[] = [];
    const recording: CostGuardPort = {
      async authorizeAgenticCall(k) {
        keys.push(k);
        return ok({ decision: 'allowed' });
      },
    };
    const router = new Router(deps({ costGuard: recording }));
    await router.route({ text: 'how does billing work end to end?' }, 'same-key');
    await router.route({ text: 'a completely different agentic question' }, 'same-key');
    expect(keys[0]).not.toBe(keys[1]); // different query under same key -> distinct idem keys
    await router.route({ text: 'how does billing work end to end?' }, 'same-key');
    expect(keys[2]).toBe(keys[0]); // true retry (same key + same query) -> same idem key
  });
});
