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
 * Client-side deadline for a `/query` call, in milliseconds.
 *
 * 35s is a deliberate value, not a round number. API Gateway's REST integration timeout is 29s,
 * and this API is edge-optimized, where that 29s cap cannot be raised; the server-side Lambda is
 * 25s. No response can therefore arrive later than roughly 29s plus TLS. 35s leaves the server's
 * own typed error room to win the race - a user who has waited that long deserves to be told WHY
 * the backend gave up, not handed a generic client timeout - while not leaving them watching a
 * spinner long after the server has definitively stopped. 45s was considered and rejected: that
 * is ~16s of dead spinner after the last moment a response could possibly arrive.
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
 * Everything else is passed through untouched, and that is safe for a specific reason rather than
 * by assumption: `/query` sanitises its own error strings. `messageForError` in
 * `src/modules/serving/handler.ts` is an exhaustive switch over the backend's error union that
 * returns caller-facing copy and withholds the internal detail - the operator's free-text pause
 * reason, and the raw AWS SDK message - keeping both in the audit record instead.
 *
 * That was NOT always true. This comment previously justified the passthrough by claiming the
 * backend's messages "are written for humans already". They were not: `freshness/paused` carried
 * whatever an operator typed at the CLI, and `retrieval/permanent` carried an AWS
 * `AccessDeniedException` complete with account id and role ARN. Both rendered here verbatim.
 *
 * So the invariant this relies on lives at the serving boundary, not in this file. If that switch
 * ever grows a passthrough arm, this becomes a leak again - which is why it is pinned by tests in
 * `handler.test.ts` ("does not leak internal detail to the caller") rather than by this comment.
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
    default:
      return error.error;
  }
}
