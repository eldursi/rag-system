// Serving handler tests: prove transport-agnostic /query behavior, including ADR-0009 audit
// logging, before the API Gateway/Lambda adapter exists.
import { describe, it, expect } from 'vitest';
import { handleQuery } from './handler.js';
import { createFakeRouter } from '../../compose.js';
import { FakeAuditLog } from '../../adapters/fake/fake-audit-log.js';
import { Router } from '../router/router.js';
import { FakeRetrieval } from '../../adapters/fake/fake-retrieval.js';
import { FakeExactLookup } from '../../adapters/fake/fake-exact-lookup.js';
import { FakeCostGuard } from '../../adapters/fake/fake-cost-guard.js';
import { FakeGrounding } from '../../adapters/fake/fake-grounding.js';
import { FakeLiveData } from '../../adapters/fake/fake-live-data.js';
import { AnswerPolicy } from '../answering/answer-policy.js';

// Groups handler behavior around the serialized response contract, because API Gateway should
// remain a thin transport adapter.
describe('handleQuery (on fakes)', () => {
  it('returns and audits a typed timeout before the Lambda hard-stop reserve', async () => {
    const router = new Router({
      // An unresponsive first boundary is enough to prove the serving deadline, rather than
      // relying on a Bedrock mock whose transport behaviour may hide the failure mode.
      freshnessGate: { authorizeAnswering: () => new Promise(() => {}) },
      retrieval: new FakeRetrieval(),
      exactLookup: new FakeExactLookup(),
      costGuard: new FakeCostGuard(),
      answerPolicy: new AnswerPolicy(new FakeGrounding()),
      liveData: new FakeLiveData(),
    });
    const audit = new FakeAuditLog();

    const res = await handleQuery(router, audit, {
      text: 'how does billing work?',
      idempotencyKey: 'deadline-test',
      traceId: 'deadline-trace',
      deadlineMs: 1,
    });

    expect(res.status).toBe(504);
    expect('kind' in res.body && res.body.kind).toBe('retrieval/timeout');
    expect(audit.events).toContainEqual(expect.objectContaining({
      traceId: 'deadline-trace', outcome: 'error', errorKind: 'retrieval/timeout', status: 504,
    }));
  });

  // Verifies normal answers are serialized as HTTP-style 200 responses, because the Lambda
  // adapter should only translate this shape to API Gateway.
  it('returns 200 with an answer for an agentic query', async () => {
    const audit = new FakeAuditLog();
    const res = await handleQuery(createFakeRouter(), audit, {
      text: 'how do our services depend on each other?',
      idempotencyKey: 'a',
    });
    expect(res.status).toBe(200);
    expect('answer' in res.body && res.body.refused).toBe(false);
  });

  // Response v2 (docs/10): every answered response carries the routed lane, a context-usage
  // percentage, a degraded flag, a server-measured latency, and the echoed correlation id.
  it('returns the v2 diagnostics on an answered response', async () => {
    const audit = new FakeAuditLog();
    const res = await handleQuery(createFakeRouter(), audit, {
      text: 'how do our services depend on each other?',
      idempotencyKey: 'a',
      traceId: 'trace-xyz',
    });
    expect(res.status).toBe(200);
    if (!('answer' in res.body)) throw new Error('expected an answer body');
    expect(res.body.lane).toBe('agentic');
    expect(res.body.degraded).toBe(false);
    expect(res.body.traceId).toBe('trace-xyz'); // echoed for log correlation
    expect(typeof res.body.latencyMs).toBe('number');
    expect(res.body.contextUsagePercent).toBeGreaterThanOrEqual(0);
    expect(res.body.contextUsagePercent).toBeLessThanOrEqual(100);
    // The same correlation id is written to the audit record.
    expect(audit.events[0]).toMatchObject({ traceId: 'trace-xyz' });
  });

  // The handler mints a traceId when the adapter did not supply one, so every response is
  // correlatable even if API Gateway omitted a request id.
  it('mints a traceId when none is supplied', async () => {
    const res = await handleQuery(createFakeRouter(), new FakeAuditLog(), {
      text: 'how do our services depend on each other?',
      idempotencyKey: 'a',
    });
    if (!('answer' in res.body)) throw new Error('expected an answer body');
    expect(res.body.traceId).toMatch(/[0-9a-f-]{36}/);
  });

  // A refusal cites nothing, so context usage is 0% but the lane/traceId diagnostics still ship.
  it('reports 0% context usage on a graceful refusal', async () => {
    const res = await handleQuery(createFakeRouter({ grounded: false }), new FakeAuditLog(), {
      text: 'how does billing work end to end?',
      idempotencyKey: 'b',
      traceId: 't-refuse',
    });
    if (!('answer' in res.body)) throw new Error('expected an answer body');
    expect(res.body.refused).toBe(true);
    expect(res.body.contextUsagePercent).toBe(0);
    expect(res.body.traceId).toBe('t-refuse');
  });

  // Error responses carry the same diagnostics so a failed request is still correlatable.
  it('carries diagnostics on an error response', async () => {
    const res = await handleQuery(createFakeRouter({ dailyCap: 0 }), new FakeAuditLog(), {
      text: 'why does billing fail end to end?',
      idempotencyKey: 'c',
      traceId: 't-err',
    });
    expect(res.status).toBe(429);
    if (!('kind' in res.body)) throw new Error('expected an error body');
    expect(res.body.traceId).toBe('t-err');
    expect(res.body.lane).toBe('agentic');
    expect(typeof res.body.latencyMs).toBe('number');
  });

  // ADR-0007's 2026-09-22 amendment: the client key correlates audit events but cannot replay
  // a completed allowance. The second identical request must be a new attempt and hit this cap.
  it('counts an identical client-key retry as a fresh paid attempt', async () => {
    const router = createFakeRouter({ dailyCap: 1 });
    const audit = new FakeAuditLog();
    const request = { text: 'why does billing fail end to end?', idempotencyKey: 'same-client-key' };
    const first = await handleQuery(router, audit, request);
    const retry = await handleQuery(router, audit, request);
    expect(first.status).toBe(200);
    expect(retry.status).toBe(429);
    expect('kind' in retry.body && retry.body.kind).toBe('cost/over-cap');
    expect(audit.events).toHaveLength(2);
    expect(audit.events.map((event) => event.idempotencyKey)).toEqual(['same-client-key', 'same-client-key']);
  });

  // Verifies graceful refusals remain successful responses, because refusal is an answer
  // policy outcome rather than an infrastructure failure.
  it('returns 200 with refused=true when ungrounded (graceful refusal is not an error)', async () => {
    const audit = new FakeAuditLog();
    const trace = [{ step: 1, type: 'grounding-block', detail: 'unsupported answer' }];
    const res = await handleQuery(createFakeRouter({ grounded: false, groundingTrace: trace }), audit, {
      text: 'how does billing work end to end?',
      idempotencyKey: 'b',
    });
    expect(res.status).toBe(200);
    expect('answer' in res.body && res.body.refused).toBe(true);
    expect(audit.events[0]).toMatchObject({ outcome: 'refused', trace });
  });

  // Verifies cost-cap errors map to 429, because callers should see a throttling/budget style
  // response when the org-wide cap blocks agentic work.
  it('returns 429 with cost/over-cap when the org-wide cap is exhausted', async () => {
    const audit = new FakeAuditLog();
    const res = await handleQuery(createFakeRouter({ dailyCap: 0 }), audit, {
      text: 'why does billing fail end to end?',
      idempotencyKey: 'c',
    });
    expect(res.status).toBe(429);
    expect('kind' in res.body && res.body.kind).toBe('cost/over-cap');
  });

  // P6a: stale/unknown evidence and a latched withdrawal are service-unavailable states, not
  // content refusals. This reaches the client as a clear 503 while the Router tests separately
  // prove it stops both exact and generated lanes before lookup/model work.
  it('returns 503 while evidence is stale or an urgent withdrawal is paused', async () => {
    for (const freshnessState of ['stale', 'paused'] as const) {
      const res = await handleQuery(createFakeRouter({ freshnessState }), new FakeAuditLog(), {
        text: 'status of PROJ-1234',
        idempotencyKey: `freshness-${freshnessState}`,
      });
      expect(res.status).toBe(503);
      expect('kind' in res.body && res.body.kind).toBe(
        freshnessState === 'paused' ? 'freshness/paused' : 'freshness/stale-or-unknown',
      );
    }
  });

  // Verifies exact-tier requests are logged with IP, timestamp, query, tier, and outcome,
  // because this audit trail is the accepted no-SSO MVP substitute.
  it('returns 200 for an identifier query via the exact tier (no cost spend)', async () => {
    // dailyCap=0 would block any agentic call; the exact tier must still succeed.
    const audit = new FakeAuditLog();
    const res = await handleQuery(createFakeRouter({ dailyCap: 0 }), audit, {
      text: 'status of PROJ-1234',
      sourceIp: '203.0.113.10',
      idempotencyKey: 'd',
    });
    expect(res.status).toBe(200);
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0]).toMatchObject({
      sourceIp: '203.0.113.10',
      queryText: 'status of PROJ-1234',
      tier: 'exact',
      outcome: 'answered',
      status: 200,
      idempotencyKey: 'd',
    });
    expect(Date.parse(audit.events[0].timestamp)).not.toBeNaN();
  });

  // Verifies audit logging fails closed, because an internal no-identity endpoint must not
  // answer queries that cannot be recorded.
  it('fails closed when the audit log cannot be written', async () => {
    const res = await handleQuery(createFakeRouter(), new FakeAuditLog(true), {
      text: 'how do our services depend on each other?',
      idempotencyKey: 'e',
    });
    expect(res.status).toBe(502);
    expect('kind' in res.body && res.body.kind).toBe('audit/backend-unavailable');
  });
});
