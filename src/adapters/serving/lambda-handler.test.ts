// lambda-handler tests: prove the API Gateway event ↔ QueryRequest/QueryResponse mapping on the
// FAKE router graph (zero AWS). The IP allowlist is the API Gateway resource policy's job, not here.
import { describe, it, expect } from 'vitest';
import { makeApiGatewayHandler, type ApiGatewayProxyEvent } from './lambda-handler.js';
import { createFakeRouter } from '../../compose.js';
import { FakeAuditLog } from '../fake/fake-audit-log.js';

function handlerWith(grounded = true) {
  return makeApiGatewayHandler(createFakeRouter({ grounded }), new FakeAuditLog());
}

function event(body: string | null, headers: Record<string, string> = {}): ApiGatewayProxyEvent {
  return { body, headers, requestContext: { identity: { sourceIp: '10.0.0.1' } } };
}

describe('makeApiGatewayHandler (fakes, no AWS calls)', () => {
  it('answers a well-formed query as 200', async () => {
    const res = await handlerWith()(event(JSON.stringify({ text: 'how do services depend on each other?' }), { 'x-idempotency-key': 'k1' }));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).refused).toBe(false);
  });

  // Response v2: the API Gateway request id flows through as the response traceId for log
  // correlation.
  it('echoes the API Gateway request id as the response traceId', async () => {
    const res = await handlerWith()({
      body: JSON.stringify({ text: 'how do services depend on each other?' }),
      headers: { 'x-idempotency-key': 'k1' },
      requestContext: { identity: { sourceIp: '10.0.0.1' }, requestId: 'apigw-req-42' },
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).traceId).toBe('apigw-req-42');
  });

  it('rejects a malformed JSON body with 400', async () => {
    const res = await handlerWith()(event('{not json', { 'x-idempotency-key': 'k1' }));
    expect(res.statusCode).toBe(400);
  });

  it('rejects a missing text field with 400', async () => {
    const res = await handlerWith()(event(JSON.stringify({ text: '   ' }), { 'x-idempotency-key': 'k1' }));
    expect(res.statusCode).toBe(400);
  });

  it('rejects a missing idempotency key with 400', async () => {
    const res = await handlerWith()(event(JSON.stringify({ text: 'a real question' })));
    expect(res.statusCode).toBe(400);
  });

  it('reads the idempotency key case-insensitively from headers', async () => {
    const res = await handlerWith()(event(JSON.stringify({ text: 'how do services depend on each other?' }), { 'X-Idempotency-Key': 'K-UP' }));
    expect(res.statusCode).toBe(200);
  });

  // A JSON body of literal "null" is valid JSON but not an object - must 400, not 500.
  it('returns 400 (not 500) for a JSON null body', async () => {
    const res = await handlerWith()(event('null', { 'x-idempotency-key': 'k1' }));
    expect(res.statusCode).toBe(400);
  });

  // A base64-encoded body (API Gateway binary handling) is decoded before parsing.
  it('decodes a base64-encoded body', async () => {
    const body = Buffer.from(JSON.stringify({ text: 'how do services depend on each other?' })).toString('base64');
    const res = await handlerWith()({ body, isBase64Encoded: true, headers: { 'x-idempotency-key': 'k1' }, requestContext: { identity: { sourceIp: '10.0.0.1' } } });
    expect(res.statusCode).toBe(200);
  });

  // Oversized text is rejected at the edge as 400, not passed through to a paid agentic call.
  it('rejects text over the max length with 400', async () => {
    const res = await handlerWith()(event(JSON.stringify({ text: 'x'.repeat(5000) }), { 'x-idempotency-key': 'k1' }));
    expect(res.statusCode).toBe(400);
  });

  // M9 (ADR-0009): a request rejected at the edge is still audit-logged, with outcome 'rejected'
  // and the source IP, so probing from allowlisted networks is still visible.
  it('audit-logs a malformed request as rejected', async () => {
    const audit = new FakeAuditLog();
    const handler = makeApiGatewayHandler(createFakeRouter({}), audit);
    const res = await handler(event('{not json', { 'x-idempotency-key': 'k1' }));
    expect(res.statusCode).toBe(400);
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0].outcome).toBe('rejected');
    expect(audit.events[0].sourceIp).toBe('10.0.0.1');
  });

  // Best-effort: an audit failure on a rejected request must NOT turn the 400 into a 500
  // (that would let malformed-request floods amplify into an outage).
  it('still returns 400 (not 500) if auditing a rejected request fails', async () => {
    const handler = makeApiGatewayHandler(createFakeRouter({}), new FakeAuditLog(true));
    const res = await handler(event(JSON.stringify({ text: '   ' }), { 'x-idempotency-key': 'k1' }));
    expect(res.statusCode).toBe(400);
  });
});
