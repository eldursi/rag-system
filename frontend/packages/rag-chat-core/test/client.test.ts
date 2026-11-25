// `RagClient` behaviour: results as values, the wire-shape guards in `toRagAnswer`, abort and
// proxy-refusal kinds (D-89).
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
  lane: 'answer',
  latencyMs: 250,
  traceId: 'trace-1',
};

describe('RagClient.query: related links', () => {
  it('keeps well-formed related entries and drops malformed ones', async () => {
    const body = {
      ...sampleAnswer,
      related: [{ title: 'SRE-204', url: 'https://wiki.example.com/a', extra: 1 }, { title: 'no url' }, 'x'],
    };
    const { fetchImpl } = fakeFetch(() => jsonResponse(200, body));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('SRE-204?');

    expect(result.ok && result.answer.related).toEqual([{ title: 'SRE-204', url: 'https://wiki.example.com/a' }]);
  });
});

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

  it('sends the optional category in the /feedback body', async () => {
    const { fetchImpl, calls } = fakeFetch(() => new Response('{"ok":true}', { status: 200 }));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    await client.submitFeedback({ traceId: 't-1', verdict: 'down', category: 'outdated' });

    expect(calls[0]?.init?.body).toBe(JSON.stringify({ traceId: 't-1', verdict: 'down', category: 'outdated' }));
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

// The API has no IP allowlist and no authentication of its own (ADR-0019, D-48), so API Gateway
// sends no bodiless 401 or 403. Such a response comes from a proxy in front of the API, in practice
// the Backstage proxy (D-89). The reader gets proxy guidance, not network or VPN advice.
describe('a bodiless 401 or 403 from a proxy tells the reader what to do about it', () => {
  it('names the proxy as the cause when the 403 body is JSON with no error field', async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(403, { Message: 'Forbidden by upstream' }));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('hello');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(403);
      expect(result.error.kind).toBe('not_allowed');
      // The sentence a colleague actually reads.
      expect(ragErrorMessage(result.error)).toContain('Backstage');
      expect(ragErrorMessage(result.error)).not.toMatch(/VPN|office network/);
      // And a heading that does not claim a fault or a network problem.
      expect(errorTitle(result.error.kind)).toBe('Access refused');
      expect(errorTone(result.error.kind)).toBe('blocked');
      // The proxy's own wording must not reach the reader.
      expect(ragErrorMessage(result.error)).not.toContain('upstream');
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
      expect(ragErrorMessage(result.error)).toContain('Backstage');
      expect(ragErrorMessage(result.error)).not.toContain('valid JSON');
    }
  });

  it('gives the same guidance for a bodiless 401 (an expired Backstage session)', async () => {
    const { fetchImpl } = fakeFetch(() => new Response('Unauthorized', { status: 401 }));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('hello');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(401);
      expect(result.error.kind).toBe('not_allowed');
      expect(errorTitle(result.error.kind)).toBe('Access refused');
    }
  });

  it("does NOT override a 403 the Lambda itself explained", async () => {
    // `request/disallowed-origin` is a real backend 403 WITH a caller-safe sentence. Replacing it
    // with proxy advice would be wrong: the proxy is fine, the page's origin is not allowed.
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

  it('still reports a cancelled request as cancelled, not as a refused request', async () => {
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

// D-143 (review row UI-1): API Gateway answers a throttle or a gateway failure with its own body,
// `{"message": ...}`, which has no `error` field. The reader saw "Request failed with status 429"
// under "Something went wrong". A busy service is temporary: say so, and say when to retry.
describe('a 429, 502, 503 or 504 without an error field reads as busy (D-143)', () => {
  it.each([429, 502, 503, 504])('HTTP %i with a gateway body maps to request/rate-limited', async (status) => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(status, { message: 'Too Many Requests' }));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('hello');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(status);
      expect(result.error.kind).toBe('request/rate-limited');
      expect(errorTitle(result.error.kind)).toBe('Ask the docs is busy');
      expect(ragErrorMessage(result.error)).toBe('Ask the docs is busy. Try again in a few seconds.');
    }
  });

  it('names the wait from Retry-After when the client can read it', async () => {
    const { fetchImpl } = fakeFetch(
      () =>
        new Response(JSON.stringify({ message: 'Too Many Requests' }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '5' },
        })
    );
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('hello');

    expect(result.ok).toBe(false);
    if (!result.ok) expect(ragErrorMessage(result.error)).toBe('Ask the docs is busy. Try again in 5 seconds.');
  });

  it('keeps the backend sentence when the body has a contract error', async () => {
    const body = { error: 'You already have a question in progress.', kind: 'request/rate-limited' };
    const { fetchImpl } = fakeFetch(() => jsonResponse(429, body));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('hello');

    expect(result).toEqual({ ok: false, status: 429, error: body });
  });

  it('a 500 without an error field is still unknown, not busy', async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(500, { message: 'Internal server error' }));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    const result = await client.query('hello');

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('unknown_error');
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

// Ticket 70 (D-120): a conversation continues by sending back the session id the last answer gave.
describe('RagClient.query: conversation session (ticket 70)', () => {
  it('sends x-rag-session-id when a session is given', async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(200, sampleAnswer));
    await new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl }).query('and for prod?', { sessionId: 'sess-1' });
    expect((calls[0]?.init?.headers as Record<string, string>)['x-rag-session-id']).toBe('sess-1');
  });

  it('sends no session header on a first question', async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(200, sampleAnswer));
    await new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl }).query('q');
    expect(calls[0]?.init?.headers).not.toHaveProperty('x-rag-session-id');
  });

  it('parses sessionId on an answer, and drops a non-string one', async () => {
    const { fetchImpl } = fakeFetch((call) =>
      jsonResponse(200, { ...sampleAnswer, sessionId: call.url.includes('bad') ? 42 : 'sess-2' })
    );
    const good = await new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl }).query('q');
    const bad = await new RagClient({ apiBaseUrl: 'https://bad.example.com', fetchImpl }).query('q');
    expect(good.ok && good.answer.sessionId).toBe('sess-2');
    expect(bad.ok && 'sessionId' in bad.answer).toBe(false);
  });
});
