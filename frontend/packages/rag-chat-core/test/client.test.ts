import { describe, expect, it, vi } from 'vitest';
import { RagClient } from '../src/client.js';
import { ragErrorMessage } from '../src/errors.js';
import { errorTitle, errorTone } from '../src/types.js';
import type { RagAnswer } from '../src/types.js';

interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

function fakeFetch(
  handler: (call: RecordedCall) => Response
): { fetchImpl: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: RecordedCall = { url: String(input), init };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const sampleAnswer: RagAnswer = {
  answer: 'The sky is blue because of Rayleigh scattering.',
  citations: [{ title: 'Sky FAQ', sourceUri: 's3://docs/sky.md', snippet: '...', modifiedAt: 123 }],
  refused: false,
  degraded: false,
  contextUsagePercent: 42,
  lane: 'exact',
  latencyMs: 250,
  traceId: 'trace-1',
};

describe('RagClient.query', () => {
  it('returns ok:true with the answer on a 2xx response', async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(200, sampleAnswer));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('why is the sky blue?');

    expect(result).toEqual({ ok: true, answer: sampleAnswer });
  });

  it('treats a refusal (refused:true) as a normal ok:true result', async () => {
    const refusal: RagAnswer = { ...sampleAnswer, answer: '', refused: true };
    const { fetchImpl } = fakeFetch(() => jsonResponse(200, refusal));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('something ungrounded');

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.answer.refused).toBe(true);
    }
  });

  it('returns ok:false with the error body on an HTTP 400', async () => {
    const errorBody = { error: 'text is required', kind: 'request/malformed', traceId: 't-400' };
    const { fetchImpl } = fakeFetch(() => jsonResponse(400, errorBody));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('');

    expect(result).toEqual({ ok: false, status: 400, error: errorBody });
  });

  it('returns a synthetic error on an HTTP 502 with a non-JSON body', async () => {
    const { fetchImpl } = fakeFetch(
      () => new Response('<html>bad gateway</html>', { status: 502 })
    );
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('hello');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(502);
      expect(result.error.kind).toBe('network_error');
      expect(typeof result.error.error).toBe('string');
    }
  });

  it('returns a synthetic ok:false error when the fetch call throws (network failure)', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('hello');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(0);
      expect(result.error).toEqual({ error: 'Failed to fetch', kind: 'network_error' });
    }
  });

  it('never rejects on network failure', async () => {
    const fetchImpl = (async () => {
      throw new Error('boom');
    }) as typeof fetch;
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    await expect(client.query('hello')).resolves.toBeDefined();
  });

  it('auto-generates a fresh idempotency key per call and sends it as a header', async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(200, sampleAnswer));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    await client.query('one');
    await client.query('two');

    expect(calls).toHaveLength(2);
    const key1 = (calls[0]?.init?.headers as Record<string, string>)['x-idempotency-key'];
    const key2 = (calls[1]?.init?.headers as Record<string, string>)['x-idempotency-key'];
    expect(key1).toBeTruthy();
    expect(key2).toBeTruthy();
    expect(key1).not.toBe(key2);
    // Loosely shaped like a UUID (works for both crypto.randomUUID and the fallback).
    expect(key1).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it('passes an explicit idempotencyKey through unchanged', async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(200, sampleAnswer));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    await client.query('hello', { idempotencyKey: 'my-fixed-key' });

    const header = (calls[0]?.init?.headers as Record<string, string>)['x-idempotency-key'];
    expect(header).toBe('my-fixed-key');
  });

  it('normalizes a trailing slash on apiBaseUrl', async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(200, sampleAnswer));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com/prod/', fetchImpl });

    await client.query('hello');

    expect(calls[0]?.url).toBe('https://api.example.com/prod/query');
  });

  it('sends the query text as a JSON body', async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(200, sampleAnswer));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    await client.query('what is the answer?');

    expect(calls[0]?.init?.body).toBe(JSON.stringify({ text: 'what is the answer?' }));
    expect(calls[0]?.init?.method).toBe('POST');
  });
});

describe('RagClient.submitFeedback', () => {
  it('returns ok:true on a 200 response', async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(200, {}));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.submitFeedback({ traceId: 't-1', verdict: 'up' });

    expect(result).toEqual({ ok: true });
    expect(calls[0]?.url).toBe('https://api.example.com/feedback');
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ traceId: 't-1', verdict: 'up' }));
  });

  it('returns ok:false on a 502 response', async () => {
    const { fetchImpl } = fakeFetch(() => new Response('bad gateway', { status: 502 }));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.submitFeedback({
      traceId: 't-1',
      verdict: 'down',
      comment: 'wrong citation',
    });

    expect(result).toEqual({ ok: false });
  });

  it('never rejects when the fetch call throws', async () => {
    const fetchImpl = (async () => {
      throw new Error('network down');
    }) as typeof fetch;
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    await expect(
      client.submitFeedback({ traceId: 't-1', verdict: 'down' })
    ).resolves.toEqual({ ok: false });
  });
});

describe('RagClient without an explicit fetchImpl', () => {
  it('falls back to the global fetch', async () => {
    const globalFetch = vi.fn(async () => jsonResponse(200, sampleAnswer));
    vi.stubGlobal('fetch', globalFetch);

    const client = new RagClient({ apiBaseUrl: 'https://api.example.com' });
    const result = await client.query('hello');

    expect(globalFetch).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(true);

    vi.unstubAllGlobals();
  });
});

/**
 * The backend's response v2 promises every field, but a client that TRUSTS that promise crashes
 * on the day it is not kept. The validator accepted any body with a string `answer` and then
 * type-narrowed it to the full RagAnswer, so `{"answer":"hi"}` — a truncated proxy response, an
 * older backend, a partial failure — produced an object whose `citations` was `undefined`. Both
 * render surfaces do `answer.citations.length`, and neither app has an error boundary, so that is
 * a white screen rather than a degraded answer.
 *
 * This package is documented as the single source of truth for the API shape, so the guarantee
 * belongs here: what `query()` returns is a COMPLETE RagAnswer or an error, never a half one.
 */
describe('RagClient.query response normalisation', () => {
  const queryWith = async (body: unknown) => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(200, body));
    return new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl }).query('q');
  };

  it('fills in a missing citations array rather than handing back undefined', async () => {
    const result = await queryWith({ answer: 'hi' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.answer.citations).toEqual([]);
    // The field every consumer dereferences without guarding.
    expect(() => result.answer.citations.length).not.toThrow();
  });

  it('defaults every other response-v2 field to a usable value', async () => {
    const result = await queryWith({ answer: 'hi' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.answer).toMatchObject({
      answer: 'hi',
      refused: false,
      degraded: false,
      contextUsagePercent: 0,
      lane: 'unknown',
      latencyMs: 0,
      traceId: '',
    });
  });

  it('keeps the real values when the backend does send them', async () => {
    const result = await queryWith(sampleAnswer);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.answer).toEqual(sampleAnswer);
  });

  it('drops citation entries that are not objects instead of rendering them', async () => {
    const result = await queryWith({ answer: 'hi', citations: [{ title: 'ok' }, null, 'nope', 7] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.answer.citations).toEqual([{ title: 'ok' }]);
  });

  it('treats a non-array citations value as no citations', async () => {
    const result = await queryWith({ answer: 'hi', citations: 'lots' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.answer.citations).toEqual([]);
  });

  it('ignores citation fields of the wrong type rather than passing them through', async () => {
    const result = await queryWith({
      answer: 'hi',
      citations: [{ title: 1, sourceUri: 'https://x', snippet: null, modifiedAt: 'soon' }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.answer.citations).toEqual([{ sourceUri: 'https://x' }]);
  });

  it('still rejects a body with no answer string', async () => {
    const result = await queryWith({ citations: [] });
    expect(result.ok).toBe(false);
  });
});

// The IP allowlist (ADR-0009) is the MVP's ONLY access control, and the chat app is served from
// CloudFront rather than from behind it - so a colleague on a home network loads the page fine and
// then cannot ask anything. API Gateway enforces that 403 before the Lambda, so there is no
// `{error, kind}` to relay, and it used to read "Request failed with status 403" (or, for a non-JSON
// body, "Response body was not valid JSON") under the heading "Something went wrong". That sends
// someone to report a bug against a system behaving exactly as configured.
describe('a 403 from the IP allowlist tells the reader what to do about it', () => {
  it('names the network as the cause when the body is API Gateway JSON with no error field', async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse(403, { Message: 'User: anonymous is not authorized to perform: execute-api:Invoke' })
    );
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('hello');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(403);
      expect(result.error.kind).toBe('not_allowed');
      // The sentence a colleague actually reads.
      expect(ragErrorMessage(result.error)).toContain('office network or VPN');
      // And a heading that does not claim a fault.
      expect(errorTitle(result.error.kind)).toBe('Not available on this network');
      expect(errorTone(result.error.kind)).toBe('blocked');
      // API Gateway's own wording must not reach the reader.
      expect(ragErrorMessage(result.error)).not.toContain('execute-api');
    }
  });

  it('says the same thing when the 403 body is not JSON at all', async () => {
    // The other shape. This path used to return a JSON-parse error, which reads as a broken backend.
    const { fetchImpl } = fakeFetch(() => new Response('<html>Forbidden</html>', { status: 403 }));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('hello');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('not_allowed');
      expect(ragErrorMessage(result.error)).toContain('office network or VPN');
      expect(ragErrorMessage(result.error)).not.toContain('valid JSON');
    }
  });

  it("does NOT override a 403 the Lambda itself explained", async () => {
    // `request/disallowed-origin` is a real backend 403 WITH a caller-safe sentence. Replacing it
    // with network advice would be wrong: the network is fine, the page's origin is not allowlisted.
    const body = { error: 'browser origin is not allowed', kind: 'request/disallowed-origin', traceId: 't-403' };
    const { fetchImpl } = fakeFetch(() => jsonResponse(403, body));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('hello');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('request/disallowed-origin');
      expect(ragErrorMessage(result.error)).toBe('browser origin is not allowed');
    }
  });

  it('still reports a cancelled request as cancelled, not as a network restriction', async () => {
    // The non-JSON branch is shared with aborts, so the abort must keep winning.
    const controller = new AbortController();
    const { fetchImpl } = fakeFetch(() => {
      controller.abort();
      return new Response('<html>Forbidden</html>', { status: 403 });
    });
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('hello', { signal: controller.signal });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).not.toBe('not_allowed');
  });
});

describe('RagClient.query: index (D-75)', () => {
  const index = { updatedAt: '2026-11-18T09:00:00Z', stale: false, partial: true };
  const run = async (body: unknown, status = 200) => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(status, body));
    return new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl }).query('q');
  };

  it('parses index on an answer', async () => {
    const result = await run({ ...sampleAnswer, index });
    expect(result.ok && result.answer.index).toEqual(index);
  });

  it('parses a null updatedAt (a source never synced)', async () => {
    const result = await run({ ...sampleAnswer, index: { ...index, updatedAt: null } });
    expect(result.ok && result.answer.index).toEqual({ ...index, updatedAt: null });
  });

  it('drops an index with a missing or mistyped field, rather than guessing', async () => {
    for (const bad of [{ updatedAt: index.updatedAt, stale: false }, { ...index, stale: 'no' }, 'x']) {
      const result = await run({ ...sampleAnswer, index: bad });
      expect(result.ok && result.answer.index).toBeUndefined();
    }
  });

  it('parses index on an error body', async () => {
    const result = await run({ error: 'Answering is paused.', kind: 'freshness/paused', index }, 503);
    expect(!result.ok && result.error.index).toEqual(index);
  });
});
