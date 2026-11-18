/**
 * The client-side vocabulary for "the request stopped before the server answered": the deadline,
 * the two abort reasons that tell a deadline apart from a user cancellation, and the copy each
 * one earns.
 *
 * Deliberately part of the base `@rag/chat-core` entry point rather than a new subpath. Both
 * render surfaces need this copy, and the Backstage plugin vendors chat-core by rewriting exactly
 * two specifiers (`@rag/chat-core` and `@rag/chat-core/react`) - a third entry point would ship a
 * tarball importing a package the host cannot resolve.
 */
import type { RagError } from './types.js';

/**
 * Client-side deadline for a `/query` call, in milliseconds (D-89). No response can arrive after
 * API Gateway's 29 s integration timeout plus TLS, so 35 s lets the server's own typed error win
 * the race without leaving the reader at a dead spinner.
 */
export const RAG_QUERY_TIMEOUT_MS = 35_000;

/**
 * The `kind` values `RagClient` produces itself, when there is no backend error body to relay.
 * (`RagError.kind` stays a plain `string`: the backend's own kinds are an open set.)
 */
export const RAG_ERROR_KIND = {
  /** The request never completed: DNS, TLS, offline, CORS, a dead proxy. */
  network: 'network_error',
  /** The client's own deadline elapsed before the server answered. */
  timeout: 'timeout',
  /** The caller stopped it: a Stop press, an unmount, or a newer question superseding this one. */
  cancelled: 'cancelled',
  /**
   * A 401 or 403 with no backend error body (D-89). The API itself is public and has no
   * authentication (ADR-0019, D-48), so such a response comes from a proxy in front of it, in
   * practice the Backstage proxy. The Lambda's own 403 (`request/disallowed-origin`) carries a
   * body, so this kind cannot shadow it.
   */
  notAllowed: 'not_allowed',
} as const;

export type RagClientErrorKind = (typeof RAG_ERROR_KIND)[keyof typeof RAG_ERROR_KIND];

/**
 * Abort reasons a caller passes to `AbortController.abort()`.
 *
 * An `AbortSignal` carries its `reason`, and `fetch` rejects with exactly that value, so the
 * reason is the only channel through which the client can learn WHICH abort happened. Without it
 * every abort looks the same as every other - and, before this, the same as a dead network.
 *
 * This is also why the hook composes its two abort sources by hand instead of calling
 * `AbortSignal.any([userSignal, AbortSignal.timeout(ms)])`: a composed signal reports only that
 * it aborted, never which input fired, so the timeout/cancel distinction would be lost. (Its
 * browser baseline is materially newer, too - Safari 17.4+ against `AbortSignal.timeout()`'s 16+
 * - which matters for a Backstage host on a corporate fleet.)
 */
export const RAG_TIMEOUT_ABORT_REASON = 'rag:timeout';
export const RAG_CANCEL_ABORT_REASON = 'rag:cancelled';

/** True when the request ended because someone stopped it, rather than because it failed. */
export function isRagAbortError(error: RagError): boolean {
  return error.kind === RAG_ERROR_KIND.timeout || error.kind === RAG_ERROR_KIND.cancelled;
}

/**
 * The sentence to show a user for a given error.
 *
 * Client-produced aborts get purpose-written copy, because their raw `error` string is a runtime
 * artefact ("signal is aborted without reason") that explains nothing.
 *
 * Everything else is passed through untouched. That is safe only because `/query` sanitises its
 * own error strings: `messageForError` in `src/modules/serving/handler.ts` returns caller-facing
 * copy and keeps internal detail (pause reason, raw AWS SDK message) in the audit record. The
 * invariant lives at the serving boundary and is pinned by `handler.test.ts` ("does not leak
 * internal detail to the caller").
 */
export function ragErrorMessage(error: RagError): string {
  switch (error.kind) {
    case RAG_ERROR_KIND.timeout:
      return (
        `No response after ${Math.round(RAG_QUERY_TIMEOUT_MS / 1000)} seconds, so the request was ` +
        'stopped. The service may be busy — please try again.'
      );
    case RAG_ERROR_KIND.cancelled:
      return 'Request cancelled.';
    // Purpose-written (D-89): there is no backend sentence to relay, and the reader can act on the
    // real cause, a proxy (in practice Backstage) that refused the request before the API saw it.
    // D-91: it names access to Ask the docs, not a proxy route - Backstage's own rag backend plugin
    // is the default route now, and the proxy is only the fallback.
    case RAG_ERROR_KIND.notAllowed:
      return (
        'A proxy in front of the docs service refused this request. If you use Backstage, sign in ' +
        'again and retry. If it still fails, ask your Backstage administrators to check access to Ask the docs.'
      );
    default:
      return error.error;
  }
}
