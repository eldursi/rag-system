// Serving handler tests: prove transport-agnostic /query behavior, including ADR-0009 audit
// logging, before the API Gateway/Lambda adapter exists.
import { describe, it, expect } from 'vitest';
import { handleQuery } from './handler.js';
import { createFakeRouter } from '../../compose.js';
import { FakeAuditLog } from '../../adapters/fake/fake-audit-log.js';

// Groups handler behavior around the serialized response contract, because API Gateway should
// remain a thin transport adapter.
describe('handleQuery (on fakes)', () => {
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
