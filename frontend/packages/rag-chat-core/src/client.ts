// `RagClient`: calls `/query` and `/feedback` and turns every outcome into a value (`RagResult`).
// It never rejects, and it validates the wire shape here so surfaces render without guards.
// Pinned against the backend by `contracts/query-response.contract.json`.
import {
  RAG_ERROR_KIND,
  RAG_TIMEOUT_ABORT_REASON,
  type RagClientErrorKind,
} from './errors.js';
import { RAG_BACKEND_ERROR_KINDS, RAG_LANES } from './types.js';
import type {
  RagAnswer,
  RagErrorKind,
  RagLane,
  RagCitation,
  RagIndexStatus,
  RagRelatedLink,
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

export interface RagRequestOptions {
  /**
   * Aborts the in-flight request. Passed straight to `fetch`, so the connection is actually torn
   * down rather than merely ignored - the difference between "the user stopped waiting" and "the
   * browser is still holding a socket open for a tab that no longer exists".
   *
   * Abort with one of the `RAG_*_ABORT_REASON` values (see `errors.ts`) to have the resulting
   * error come back as `kind: 'timeout'` or `kind: 'cancelled'`; a bare `abort()` is reported as
   * a cancellation.
   */
  signal?: AbortSignal;
}

export interface RagQueryOptions extends RagRequestOptions {
  /** Idempotency key sent as `x-idempotency-key`. A fresh UUID is generated if omitted. */
  idempotencyKey?: string;
  /**
   * The conversation to continue (ticket 70, D-120): the `sessionId` of the previous answer, sent
   * as `x-rag-session-id`. Omit it for the first question of a conversation.
   */
  sessionId?: string;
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
    const signal = opts?.signal;

    // Short-circuit an already-aborted signal. `fetch` would do this itself, but a host-supplied
    // `fetchImpl` (Backstage's wrapper, a proxy, a polyfill) need not, and an abort that still
    // sent the request would bill a query nobody is waiting for.
    if (signal?.aborted) {
      return { ok: false, status: 0, error: toRequestError(signal.reason, signal) };
    }

    let baseUrl: string;
    try {
      baseUrl = await this.resolveBaseUrl();
    } catch (err) {
      // A host that cannot tell us where the API is cannot be asked a question. Reported as a
      // normal error result, because this method's contract is that it never rejects.
      return { ok: false, status: 0, error: toRequestError(err, signal, 'Could not resolve the RAG API URL') };
    }

    // Re-checked, because resolving the base URL is an async round-trip in the host that matters
    // most: Backstage's `discoveryApi.getBaseUrl()`. An abort landing inside that window used to
    // still send the request - and, with a `fetchImpl` that ignores an already-aborted signal,
    // wait on it forever.
    if (signal?.aborted) {
      return { ok: false, status: 0, error: toRequestError(signal.reason, signal) };
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${baseUrl}/query`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-idempotency-key': idempotencyKey,
          ...(opts?.sessionId ? { 'x-rag-session-id': opts.sessionId } : {}),
        },
        body: JSON.stringify({ text }),
        ...(signal ? { signal } : {}),
      });
    } catch (err) {
      return { ok: false, status: 0, error: toRequestError(err, signal) };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch (err) {
      // An abort can land here too: the headers arrived, the body read did not finish - so the abort
      // check comes first and keeps its own copy.
      if (isProxyRefusal(response.status) && !signal?.aborted) {
        return { ok: false, status: response.status, error: toNotAllowedError(response.status) };
      }
      return {
        ok: false,
        status: response.status,
        error: toRequestError(err, signal, 'Response body was not valid JSON'),
      };
    }

    const answer = response.ok ? toRagAnswer(body) : null;
    if (answer) {
      return { ok: true, answer };
    }

    return {
      ok: false,
      status: response.status,
      error: toRagError(body, response.status, response.headers.get('retry-after')),
    };
  }

  /** POST `/feedback`. Resolves to `{ok:true}` on a 2xx response, `{ok:false}` otherwise — never rejects. */
  async submitFeedback(
    input: RagFeedbackInput,
    opts?: RagRequestOptions
  ): Promise<RagFeedbackResult> {
    const signal = opts?.signal;
    if (signal?.aborted) return { ok: false };
    try {
      const response = await this.fetchImpl(`${await this.resolveBaseUrl()}/feedback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
        ...(signal ? { signal } : {}),
      });
      return { ok: response.ok };
    } catch {
      // Feedback has no error surface beyond ok/not-ok, so an abort needs no kind of its own
      // here - a cancelled report is simply a report that did not land.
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
    index: toRagIndex(body.index),
    ...toRagRelated(body.related),
    refused: typeof body.refused === 'boolean' ? body.refused : false,
    degraded: typeof body.degraded === 'boolean' ? body.degraded : false,
    contextUsagePercent:
      typeof body.contextUsagePercent === 'number' && Number.isFinite(body.contextUsagePercent)
        ? body.contextUsagePercent
        : 0,
    lane: toRagLane(body.lane),
    latencyMs:
      typeof body.latencyMs === 'number' && Number.isFinite(body.latencyMs) ? body.latencyMs : 0,
    traceId: typeof body.traceId === 'string' ? body.traceId : '',
    ...(typeof body.sessionId === 'string' && body.sessionId !== '' ? { sessionId: body.sessionId } : {}),
  };
}

// A tier this build does not recognise is data, not a crash: the backend may ship a new one before
// the client is redeployed. It narrows to 'unknown', which `laneLabel` renders as no badge at all.
function toRagLane(value: unknown): RagLane {
  return typeof value === 'string' && (RAG_LANES as readonly string[]).includes(value)
    ? (value as RagLane)
    : 'unknown';
}

/**
 * `index` (D-75) is all-or-nothing: an object missing any of its three fields, or with a wrong
 * type, is dropped, so the UI never shows an age or a warning built from a half-read value. A
 * backend from before D-75 sends none; that reads as "no index line", not as an error.
 */
function toRagIndex(value: unknown): RagIndexStatus | undefined {
  if (!isRecord(value)) return undefined;
  const { updatedAt, stale, partial } = value;
  if ((typeof updatedAt !== 'string' && updatedAt !== null) || typeof stale !== 'boolean' || typeof partial !== 'boolean') {
    return undefined;
  }
  return { updatedAt, stale, partial };
}

/** Related links (D-53): an entry without a string title and url is dropped. The key is absent when none remain. */
function toRagRelated(value: unknown): { related?: RagRelatedLink[] } {
  if (!Array.isArray(value)) return {};
  const related: RagRelatedLink[] = [];
  for (const entry of value) {
    if (isRecord(entry) && typeof entry.title === 'string' && typeof entry.url === 'string') {
      related.push({ title: entry.title, url: entry.url });
    }
  }
  return related.length > 0 ? { related } : {};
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

// A kind this build does not recognise narrows to 'unknown_error', which `errorTone` treats as
// 'broken'. The backend may ship a new kind before the client is redeployed; that must degrade,
// not throw.
function toRagErrorKind(value: unknown): RagErrorKind {
  if (typeof value !== 'string') return 'unknown_error';
  if ((RAG_BACKEND_ERROR_KINDS as readonly string[]).includes(value)) return value as RagErrorKind;
  if (value === 'network_error' || value === 'timeout' || value === 'cancelled') return value;
  return 'unknown_error';
}

function toRagError(body: unknown, status: number, retryAfter: string | null): RagError {
  if (isRecord(body) && typeof body.error === 'string') {
    return {
      error: body.error,
      kind: toRagErrorKind(body.kind),
      lane: typeof body.lane === 'string' ? toRagLane(body.lane) : undefined,
      latencyMs: typeof body.latencyMs === 'number' ? body.latencyMs : undefined,
      traceId: typeof body.traceId === 'string' ? body.traceId : undefined,
      index: toRagIndex(body.index),
    };
  }
  // Reached only when the response carried no `{error}` to relay.
  if (isProxyRefusal(status)) return toNotAllowedError(status);
  if (isBusy(status)) return { error: busyMessage(retryAfter), kind: 'request/rate-limited' };
  return { error: `Request failed with status ${status}`, kind: 'unknown_error' };
}

/**
 * True for the statuses of a busy or failing gateway (D-143, review row UI-1). API Gateway answers a
 * throttle, a gateway error or a gateway timeout with its own `{"message": ...}` body, which has no
 * `error` to relay. A 500 is not here: the Backstage backend turns the gateway 500 of a throttled
 * Lambda into a 503 with a contract body (D-141), and any other 500 is a fault, not a busy service.
 * A non-JSON body does not reach this function (it stays `network_error`).
 */
function isBusy(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

/**
 * The sentence for a busy service. `Retry-After` in seconds names the wait; an HTTP date, or a
 * header a cross-origin response hides, falls back to "a few seconds".
 */
function busyMessage(retryAfter: string | null): string {
  const seconds = retryAfter !== null && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter.trim()) : 0;
  const wait = seconds > 0 ? `${seconds} second${seconds === 1 ? '' : 's'}` : 'a few seconds';
  return `Ask the docs is busy. Try again in ${wait}.`;
}

/**
 * True for the statuses a proxy uses to refuse a request (D-89). The API itself has no
 * authentication (ADR-0019), so only a proxy in front of it, such as Backstage, sends these.
 */
function isProxyRefusal(status: number): boolean {
  return status === 401 || status === 403;
}

/**
 * A 401 or 403 with no `{error}` to relay: a proxy refused the request (D-89).
 *
 * Needed in two places because the proxy may answer with its own JSON (which parses but carries no
 * `error`) or with a non-JSON body (which fails `response.json()`). Both are the same fact for the
 * reader. `error` holds the technical cause; the sentence a colleague reads comes from
 * `ragErrorMessage`, which owns the copy for every client-produced kind.
 */
function toNotAllowedError(status: number): RagError {
  return { error: `refused by a proxy in front of the RAG API (HTTP ${status})`, kind: RAG_ERROR_KIND.notAllowed };
}

function toNetworkError(err: unknown, fallbackMessage = 'Network error'): RagError {
  const message = err instanceof Error ? err.message : fallbackMessage;
  return { error: message, kind: RAG_ERROR_KIND.network };
}

/**
 * Map a failed request to an error, telling an abort apart from a genuine network failure.
 *
 * Everything used to collapse into `kind: 'network_error'`, which meant a UI could not tell the
 * user whether the connection died, whether their own Stop press worked, or whether the client
 * gave up waiting - three situations needing three different sentences, and only one of them a
 * reason to suspect the network.
 */
function toRequestError(err: unknown, signal?: AbortSignal, fallbackMessage?: string): RagError {
  const abortKind = abortKindOf(err, signal);
  if (abortKind === RAG_ERROR_KIND.timeout) {
    return { error: 'The request timed out.', kind: abortKind };
  }
  if (abortKind === RAG_ERROR_KIND.cancelled) {
    return { error: 'The request was cancelled.', kind: abortKind };
  }
  return toNetworkError(err, fallbackMessage);
}

/** `'timeout'` / `'cancelled'` if this failure was an abort, `null` if it was a real failure. */
function abortKindOf(err: unknown, signal?: AbortSignal): RagClientErrorKind | null {
  const errName = nameOf(err);
  // The signal is the authority: a host `fetchImpl` may reject with its own wrapper error rather
  // than the spec'd AbortError, so an aborted signal counts even when the name says otherwise.
  if (!signal?.aborted && errName !== 'AbortError' && errName !== 'TimeoutError') {
    return null;
  }
  const isTimeout =
    errName === 'TimeoutError' ||
    signal?.reason === RAG_TIMEOUT_ABORT_REASON ||
    err === RAG_TIMEOUT_ABORT_REASON ||
    // `AbortSignal.timeout()` aborts with a TimeoutError DOMException as its reason.
    nameOf(signal?.reason) === 'TimeoutError';
  return isTimeout ? RAG_ERROR_KIND.timeout : RAG_ERROR_KIND.cancelled;
}

function nameOf(value: unknown): string {
  return isRecord(value) && typeof value.name === 'string' ? value.name : '';
}
