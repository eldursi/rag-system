import type {
  RagAnswer,
  RagCitation,
  RagError,
  RagFeedbackInput,
  RagFeedbackResult,
  RagResult,
} from './types.js';

/**
 * Where the API lives. A plain string is the common case. A resolver is for hosts that only know
 * the base URL asynchronously - notably Backstage, whose `discoveryApi.getBaseUrl('proxy')` is a
 * promise because the frontend and backend need not share an origin. Resolving lazily, per
 * request, lets a host build the client synchronously without hardcoding a same-origin path.
 */
export type RagApiBaseUrl = string | (() => string | Promise<string>);

export interface RagClientOptions {
  /** Base URL of the RAG `/query` + `/feedback` API, e.g. `https://api.example.com/prod`. */
  apiBaseUrl: RagApiBaseUrl;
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
  private readonly apiBaseUrl: RagApiBaseUrl;
  private readonly fetchImpl: typeof fetch;

  constructor(options: RagClientOptions) {
    // A string is normalised once, up front, so a bad literal still fails fast at construction.
    // A resolver is normalised per call - its value is not knowable yet.
    this.apiBaseUrl =
      typeof options.apiBaseUrl === 'string' ? normalizeBaseUrl(options.apiBaseUrl) : options.apiBaseUrl;
    this.fetchImpl = options.fetchImpl ?? resolveGlobalFetch();
  }

  private async resolveBaseUrl(): Promise<string> {
    return typeof this.apiBaseUrl === 'string'
      ? this.apiBaseUrl
      : normalizeBaseUrl(await this.apiBaseUrl());
  }

  /** POST `/query` with `{ text }`. Resolves to `{ok:true, answer}` or `{ok:false, status, error}` — never rejects. */
  async query(text: string, opts?: RagQueryOptions): Promise<RagResult> {
    const idempotencyKey = opts?.idempotencyKey ?? generateIdempotencyKey();

    let baseUrl: string;
    try {
      baseUrl = await this.resolveBaseUrl();
    } catch (err) {
      // A host that cannot tell us where the API is cannot be asked a question. Reported as a
      // normal error result, because this method's contract is that it never rejects.
      return { ok: false, status: 0, error: toNetworkError(err, 'Could not resolve the RAG API URL') };
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${baseUrl}/query`, {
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

    const answer = response.ok ? toRagAnswer(body) : null;
    if (answer) {
      return { ok: true, answer };
    }

    return { ok: false, status: response.status, error: toRagError(body, response.status) };
  }

  /** POST `/feedback`. Resolves to `{ok:true}` on a 2xx response, `{ok:false}` otherwise — never rejects. */
  async submitFeedback(input: RagFeedbackInput): Promise<RagFeedbackResult> {
    try {
      const response = await this.fetchImpl(`${await this.resolveBaseUrl()}/feedback`, {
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

/**
 * Turn a `/query` body into a COMPLETE `RagAnswer`, or null if it is not an answer at all.
 *
 * The old check accepted any body with a string `answer` and then type-narrowed it to the whole
 * interface, so a truncated proxy response or an older backend produced an object whose
 * `citations` was `undefined`. Every render surface does `answer.citations.length`, and neither
 * app mounts an error boundary, so that was a white screen rather than a degraded answer.
 *
 * This package is the single source of truth for the API shape, so the guarantee belongs here
 * rather than as defensive `?? []` at each render site: a caller that receives `{ok: true}` holds
 * a value it can render field-by-field without guarding. Unknown fields are dropped rather than
 * passed through, so a backend change cannot leak an unvalidated value into the UI.
 */
function toRagAnswer(body: unknown): RagAnswer | null {
  if (!isRecord(body) || typeof body.answer !== 'string') return null;
  return {
    answer: body.answer,
    citations: toRagCitations(body.citations),
    refused: typeof body.refused === 'boolean' ? body.refused : false,
    degraded: typeof body.degraded === 'boolean' ? body.degraded : false,
    contextUsagePercent:
      typeof body.contextUsagePercent === 'number' && Number.isFinite(body.contextUsagePercent)
        ? body.contextUsagePercent
        : 0,
    lane: typeof body.lane === 'string' ? body.lane : 'unknown',
    latencyMs:
      typeof body.latencyMs === 'number' && Number.isFinite(body.latencyMs) ? body.latencyMs : 0,
    traceId: typeof body.traceId === 'string' ? body.traceId : '',
  };
}

/** Citations are evidence: a malformed entry is dropped rather than rendered as a broken card. */
function toRagCitations(value: unknown): RagCitation[] {
  if (!Array.isArray(value)) return [];
  const citations: RagCitation[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const citation: RagCitation = {};
    if (typeof entry.title === 'string') citation.title = entry.title;
    if (typeof entry.sourceUri === 'string') citation.sourceUri = entry.sourceUri;
    if (typeof entry.snippet === 'string') citation.snippet = entry.snippet;
    if (typeof entry.modifiedAt === 'number' && Number.isFinite(entry.modifiedAt)) {
      citation.modifiedAt = entry.modifiedAt;
    }
    citations.push(citation);
  }
  return citations;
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
