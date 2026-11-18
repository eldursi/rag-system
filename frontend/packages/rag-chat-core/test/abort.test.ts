import { describe, expect, it } from 'vitest';
import { RagClient } from '../src/client.js';
import {
  RAG_CANCEL_ABORT_REASON,
  RAG_ERROR_KIND,
  RAG_QUERY_TIMEOUT_MS,
  ragErrorMessage,
} from '../src/errors.js';
import type { RagAnswer } from '../src/types.js';

/**
 * A `/query` that hangs used to leave the UI on "Asking…" forever, and the client mapped EVERY
 * fetch rejection - abort included - to `{status:0, kind:'network_error'}`. That made a
 * deliberate stop indistinguishable from a dead network, so no caller could explain to the user
 * why the request ended. These tests pin the two halves of the fix: `signal` reaches `fetch`, and
 * an abort comes back as its own kind, with a timeout told apart from a cancellation.
 */

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const sampleAnswer: RagAnswer = {
  answer: 'ok',
  citations: [],
  refused: false,
  degraded: false,
  contextUsagePercent: 1,
  lane: 'agentic',
  latencyMs: 10,
  traceId: 't-1',
};

interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

function recordingFetch(handler: (call: RecordedCall) => Response | Promise<Response>): {
  fetchImpl: typeof fetch;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: RecordedCall = { url: String(input), init };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

/**
 * A fetch that behaves like the real one under abort: it never settles on its own, and rejects
 * with the signal's own `reason` the moment the signal fires (the WHATWG behaviour the abort
 * mapping relies on).
 */
function abortableFetch(): typeof fetch {
  return ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) return;
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    })) as typeof fetch;
}

describe('RagQueryOptions.signal', () => {
  it('threads the caller signal into the /query fetch', async () => {
    const { fetchImpl, calls } = recordingFetch(() => jsonResponse(200, sampleAnswer));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });
    const controller = new AbortController();

    await client.query('hello', { signal: controller.signal });

    expect(calls[0]?.init?.signal).toBe(controller.signal);
  });

  it('threads the caller signal into the /feedback fetch', async () => {
    const { fetchImpl, calls } = recordingFetch(() => jsonResponse(200, {}));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });
    const controller = new AbortController();

    await client.submitFeedback({ traceId: 't-1', verdict: 'up' }, { signal: controller.signal });

    expect(calls[0]?.init?.signal).toBe(controller.signal);
  });

  it('does not send a signal when the caller passes none', async () => {
    const { fetchImpl, calls } = recordingFetch(() => jsonResponse(200, sampleAnswer));
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });

    await client.query('hello');

    expect(calls[0]?.init?.signal).toBeUndefined();
  });

  it('does not send the request when the abort lands while the base URL is still resolving', async () => {
    const { fetchImpl, calls } = recordingFetch(() => jsonResponse(200, sampleAnswer));
    const controller = new AbortController();
    // An async resolver, as the Backstage plugin uses (`discoveryApi.getBaseUrl()`).
    const client = new RagClient({
      apiBaseUrl: async () => {
        controller.abort(RAG_CANCEL_ABORT_REASON);
        return 'https://api.example.com';
      },
      fetchImpl,
    });

    const result = await client.query('hello', { signal: controller.signal });

    expect(calls).toHaveLength(0);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe(RAG_ERROR_KIND.cancelled);
  });

  /**
   * An already-aborted request must not even ASK where the API is. Resolving the base URL is a
   * network round-trip in the Backstage host (`discoveryApi.getBaseUrl()`), and spending it on a
   * request that is already dead is waste the caller cannot see.
   */
  it('never calls fetch, or even resolves the base URL, when the signal is already aborted', async () => {
    const { fetchImpl, calls } = recordingFetch(() => jsonResponse(200, sampleAnswer));
    let resolverCalls = 0;
    const client = new RagClient({
      apiBaseUrl: () => {
        resolverCalls += 1;
        return 'https://api.example.com';
      },
      fetchImpl,
    });
    const controller = new AbortController();
    controller.abort(RAG_CANCEL_ABORT_REASON);

    const result = await client.query('hello', { signal: controller.signal });

    expect(calls).toHaveLength(0);
    expect(resolverCalls).toBe(0);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe(RAG_ERROR_KIND.cancelled);
  });
});

describe('RagClient abort error kinds', () => {
  it('reports a deadline abort as kind "timeout", not "network_error"', async () => {
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl: abortableFetch() });
    const controller = new AbortController();

    const pending = client.query('hello', { signal: controller.signal });
    controller.abort(new DOMException('deadline', 'TimeoutError'));
    const result = await pending;

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(0);
    expect(result.error.kind).toBe(RAG_ERROR_KIND.timeout);
  });

  it('reports a caller cancellation as kind "cancelled", not "timeout"', async () => {
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl: abortableFetch() });
    const controller = new AbortController();

    const pending = client.query('hello', { signal: controller.signal });
    controller.abort(RAG_CANCEL_ABORT_REASON);
    const result = await pending;

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(0);
    expect(result.error.kind).toBe(RAG_ERROR_KIND.cancelled);
  });

  it('treats a bare abort with no reason as a cancellation', async () => {
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl: abortableFetch() });
    const controller = new AbortController();

    const pending = client.query('hello', { signal: controller.signal });
    controller.abort();
    const result = await pending;

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe(RAG_ERROR_KIND.cancelled);
  });

  it('recognises a stock AbortSignal.timeout() as a timeout', async () => {
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl: abortableFetch() });

    const result = await client.query('hello', { signal: AbortSignal.timeout(1) });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe(RAG_ERROR_KIND.timeout);
  });

  it('still reports a genuine network failure as "network_error" when a signal is present', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });
    const controller = new AbortController();

    const result = await client.query('hello', { signal: controller.signal });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe(RAG_ERROR_KIND.network);
  });

  it('never rejects when the request is aborted', async () => {
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl: abortableFetch() });
    const controller = new AbortController();

    const pending = client.query('hello', { signal: controller.signal });
    controller.abort(RAG_CANCEL_ABORT_REASON);

    await expect(pending).resolves.toBeDefined();
  });

  it('reports an aborted /feedback post as a plain failure without rejecting', async () => {
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl: abortableFetch() });
    const controller = new AbortController();

    const pending = client.submitFeedback({ traceId: 't-1', verdict: 'up' }, { signal: controller.signal });
    controller.abort(RAG_CANCEL_ABORT_REASON);

    await expect(pending).resolves.toEqual({ ok: false });
  });
});

describe('ragErrorMessage', () => {
  it('gives a timeout its own copy, naming the deadline the user actually waited', () => {
    const message = ragErrorMessage({ error: 'The request timed out.', kind: RAG_ERROR_KIND.timeout });
    expect(message).toContain(String(Math.round(RAG_QUERY_TIMEOUT_MS / 1000)));
    expect(message).toMatch(/again/i);
  });

  it('gives a cancellation different copy from a timeout', () => {
    const timeout = ragErrorMessage({ error: 'x', kind: RAG_ERROR_KIND.timeout });
    const cancelled = ragErrorMessage({ error: 'x', kind: RAG_ERROR_KIND.cancelled });
    expect(cancelled).not.toBe(timeout);
    expect(cancelled).toMatch(/cancel/i);
  });

  it('passes a backend error message through untouched', () => {
    expect(ragErrorMessage({ error: 'text is required', kind: 'validation_error' })).toBe(
      'text is required'
    );
  });

  it('passes a real network failure through untouched', () => {
    expect(ragErrorMessage({ error: 'Failed to fetch', kind: RAG_ERROR_KIND.network })).toBe(
      'Failed to fetch'
    );
  });
});

describe('RAG_QUERY_TIMEOUT_MS', () => {
  /**
   * The value is a deliberate trade-off against the server's own ceiling, not a round number:
   * API Gateway's REST integration timeout is 29s (edge-optimized, so uncapped-raising is not an
   * option) over a 25s Lambda. Below ~30s the client would pre-empt the server's typed error;
   * far above it the user stares at a spinner the server has already abandoned.
   */
  it('sits just above the server-side ceiling rather than far past it', () => {
    expect(RAG_QUERY_TIMEOUT_MS).toBeGreaterThan(30_000);
    expect(RAG_QUERY_TIMEOUT_MS).toBeLessThanOrEqual(40_000);
  });
});
