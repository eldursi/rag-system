import type { RagAnswer, RagError, RagFeedbackInput, RagFeedbackResult, RagResult } from './types.js';

export interface RagClientOptions {
  /** Base URL of the RAG `/query` + `/feedback` API, e.g. `https://api.example.com/prod`. */
  apiBaseUrl: string;
  /** Override for `fetch` (tests, non-global-fetch hosts, Backstage's fetch wrapper, ...). */
  fetchImpl?: typeof fetch;
}

export interface RagQueryOptions {
  /** Idempotency key sent as `x-idempotency-key`. A fresh UUID is generated if omitted. */
  idempotencyKey?: string;
}

/**
 * Framework-agnostic client for the RAG backend's `/query` and `/feedback` endpoints.
 * Never throws on HTTP-level failures (4xx/5xx) or malformed bodies — those are reported
 * through the returned discriminated result. Only truly unexpected internal errors would
 * escape as a rejected promise, and both public methods guard against that themselves.
 */
export class RagClient {
  private readonly apiBaseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: RagClientOptions) {
    this.apiBaseUrl = normalizeBaseUrl(options.apiBaseUrl);
    this.fetchImpl = options.fetchImpl ?? resolveGlobalFetch();
  }

  /** POST `/query` with `{ text }`. Resolves to `{ok:true, answer}` or `{ok:false, status, error}` — never rejects. */
  async query(text: string, opts?: RagQueryOptions): Promise<RagResult> {
    const idempotencyKey = opts?.idempotencyKey ?? generateIdempotencyKey();

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.apiBaseUrl}/query`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-idempotency-key': idempotencyKey,
        },
        body: JSON.stringify({ text }),
      });
    } catch (err) {
      return { ok: false, status: 0, error: toNetworkError(err) };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (err) {
      return {
        ok: false,
        status: response.status,
        error: toNetworkError(err, 'Response body was not valid JSON'),
      };
    }

    if (response.ok && isRagAnswerLike(body)) {
      return { ok: true, answer: body };
    }

    return { ok: false, status: response.status, error: toRagError(body, response.status) };
  }

  /** POST `/feedback`. Resolves to `{ok:true}` on a 2xx response, `{ok:false}` otherwise — never rejects. */
  async submitFeedback(input: RagFeedbackInput): Promise<RagFeedbackResult> {
    try {
      const response = await this.fetchImpl(`${this.apiBaseUrl}/feedback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
      return { ok: response.ok };
    } catch {
      return { ok: false };
    }
  }
}

function normalizeBaseUrl(apiBaseUrl: string): string {
  return apiBaseUrl.replace(/\/+$/, '');
}

function resolveGlobalFetch(): typeof fetch {
  const g = globalThis as { fetch?: typeof fetch };
  if (typeof g.fetch === 'function') {
    return g.fetch.bind(globalThis);
  }
  return () => {
    throw new Error(
      '@rag/chat-core: no global fetch available; pass { fetchImpl } to the RagClient constructor.'
    );
  };
}

function generateIdempotencyKey(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (typeof g.crypto?.randomUUID === 'function') {
    return g.crypto.randomUUID();
  }
  // Fallback RFC-4122-ish v4 UUID for environments without crypto.randomUUID.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isRagAnswerLike(body: unknown): body is RagAnswer {
  return isRecord(body) && typeof body.answer === 'string';
}

function toRagError(body: unknown, status: number): RagError {
  if (isRecord(body) && typeof body.error === 'string') {
    return {
      error: body.error,
      kind: typeof body.kind === 'string' ? body.kind : 'unknown_error',
      lane: typeof body.lane === 'string' ? body.lane : undefined,
      latencyMs: typeof body.latencyMs === 'number' ? body.latencyMs : undefined,
      traceId: typeof body.traceId === 'string' ? body.traceId : undefined,
    };
  }
  return { error: `Request failed with status ${status}`, kind: 'unknown_error' };
}

function toNetworkError(err: unknown, fallbackMessage = 'Network error'): RagError {
  const message = err instanceof Error ? err.message : fallbackMessage;
  return { error: message, kind: 'network_error' };
}
