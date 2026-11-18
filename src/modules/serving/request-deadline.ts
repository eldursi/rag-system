// Request-scoped cancellation context. This is the AWS-FREE half of the deadline mechanism: an
// ambient AbortSignal that the serving module establishes for the answer-producing work, and that
// the adapter layer reads to cancel whatever transport it happens to be using.
//
// It lives in `modules/` and NOT in `adapters/` on purpose. The serving module is the thing that
// OWNS a request deadline - it decides what runs inside one and what (the audit write) runs
// outside. Placing the store in `adapters/` forced `handler.ts` to import downward into the
// adapter layer, inverting the dependency direction the hexagon exists to protect. Nothing here
// knows about AWS, HTTP, or Lambda; `node:async_hooks` is stdlib, like `node:crypto` in
// `handler.ts`. The adapter-bound decorator that consumes this store stays in
// `src/adapters/request-deadline.ts`, which may import modules - that direction is allowed.
import { AsyncLocalStorage } from 'node:async_hooks';

const requestAbortSignals = new AsyncLocalStorage<AbortSignal>();

/** Runs only the answer-producing work under a request deadline. Audit writes run outside it. */
export function withRequestDeadline<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  return requestAbortSignals.run(signal, work);
}

/**
 * The deadline signal of the in-flight request, or `undefined` outside one. Adapters use this to
 * inherit cancellation without the domain threading an AbortSignal through every port.
 */
export function currentRequestAbortSignal(): AbortSignal | undefined {
  return requestAbortSignals.getStore();
}
