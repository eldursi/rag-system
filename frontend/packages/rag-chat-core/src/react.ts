/**
 * React hooks on top of `RagClient`. Kept in a separate entry point (`@rag/chat-core/react`)
 * so the base `@rag/chat-core` import has zero React dependency — non-React hosts (a Node
 * script, a different UI framework) can import the client without pulling React in.
 *
 * React itself is an optional peer dependency of `@rag/chat-core`; only importing from this
 * entry point requires it to be installed.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RagClient, RagQueryOptions } from './client.js';
import { RAG_CANCEL_ABORT_REASON, RAG_QUERY_TIMEOUT_MS, RAG_TIMEOUT_ABORT_REASON } from './errors.js';
import { NEW_CONVERSATION, addTurn, type RagConversation } from './conversation.js';
import type { RagFeedbackInput, RagResult } from './types.js';

export interface UseRagQueryResult {
  /**
   * Asks one question. Resolves to the result it stored, or null when the result was dropped (a
   * newer question overtook it, or the tree unmounted).
   */
  ask: (text: string, opts?: RagQueryOptions) => Promise<RagResult | null>;
  /** Stops the in-flight request, if any. The result comes back as `kind: 'cancelled'`. */
  cancel: () => void;
  loading: boolean;
  result: RagResult | null;
}

/**
 * Drives a single `RagClient.query()` call and tracks its loading/result state.
 *
 * This hook is the only loading-state owner for `<RagChat>`, which both surfaces render (the
 * standalone page and the Backstage plugin, D-90), so the three things that can go wrong with an in-flight request
 * are handled once, here:
 *
 * 1. **It never comes back.** Every call carries a `timeoutMs` deadline, after which the request
 *    is aborted and reported as `kind: 'timeout'`. Without it a wedged backend left the UI on
 *    "Asking…" with no escape.
 * 2. **The tree unmounts while it is in flight.** The request is aborted on unmount and no state
 *    is set afterwards - navigating away mid-query used to set state on a dead tree and left the
 *    browser holding a socket for a page nobody is looking at.
 * 3. **A newer question supersedes it.** Two Enter presses in the same frame both observe
 *    `loading === false` (`setLoading(true)` has not flushed yet), so the component-level guard
 *    cannot stop the second. A monotonic request id decides which response is allowed to land.
 */
export function useRagQuery(
  client: RagClient,
  timeoutMs: number = RAG_QUERY_TIMEOUT_MS
): UseRagQueryResult {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<RagResult | null>(null);

  /** Monotonic: only the response whose id is still the latest may write state. */
  const latestRequestId = useRef(0);
  const inFlight = useRef<AbortController | null>(null);
  /**
   * React 18 turned a setState-after-unmount into a silent no-op, so under the test renderer this
   * flag is belt-and-braces and cannot be mutation-tested. It stays because the Backstage plugin
   * still declares `react: ^17 || ^18` as a peer, and on 17 the same call logs a warning at every
   * host that navigates away mid-query.
   */
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      inFlight.current?.abort(RAG_CANCEL_ABORT_REASON);
      inFlight.current = null;
    };
  }, []);

  const cancel = useCallback(() => {
    inFlight.current?.abort(RAG_CANCEL_ABORT_REASON);
  }, []);

  const ask = useCallback(
    async (text: string, opts?: RagQueryOptions) => {
      const requestId = latestRequestId.current + 1;
      latestRequestId.current = requestId;

      // A newer question cancels the older one rather than racing it: the answer is already
      // unwanted, and the socket is better released than left to finish into a void.
      inFlight.current?.abort(RAG_CANCEL_ABORT_REASON);

      const controller = new AbortController();
      inFlight.current = controller;

      /*
       * Hand-rolled rather than `AbortSignal.any([controller.signal, AbortSignal.timeout(ms)])`,
       * for two independent reasons:
       *
       * - A composed signal reports only THAT it aborted, never which input fired. The whole
       *   point of the two abort reasons is that a timeout and a user cancellation need different
       *   copy; `AbortSignal.any()` would throw that distinction away.
       * - Its browser baseline is materially newer than `AbortSignal.timeout()`'s (Safari 17.4+
       *   against 16+), and this ships into a Backstage host on a corporate fleet where the
       *   browser floor is not ours to choose.
       *
       * `setTimeout`/`clearTimeout` cost three lines and have no baseline question at all.
       */
      const timer = setTimeout(() => controller.abort(RAG_TIMEOUT_ABORT_REASON), timeoutMs);

      setLoading(true);
      try {
        const next = await client.query(text, { ...opts, signal: controller.signal });
        // Drop the response outright if the tree is gone or a newer ask() has overtaken this one.
        // The id check matters even though the superseded request was aborted above: a host
        // `fetchImpl` need not honour abort, and then a stale answer would land on a fresh one.
        if (!mounted.current || requestId !== latestRequestId.current) return null;
        setResult(next);
        return next;
      } finally {
        clearTimeout(timer);
        if (inFlight.current === controller) inFlight.current = null;
        // Only the newest request may clear `loading` - otherwise a superseded one finishing
        // first would show an idle form while a real request is still running.
        if (mounted.current && requestId === latestRequestId.current) setLoading(false);
      }
    },
    [client, timeoutMs]
  );

  return { ask, cancel, loading, result };
}

export interface UseRagConversationResult {
  /**
   * Asks a question in this conversation: it sends back the session the last answer ended in.
   * Resolves to the result added to the thread, or null when it was dropped (overtaken or reset).
   */
  ask: (text: string) => Promise<RagResult | null>;
  /** Stops the in-flight request, if any; it shows as a cancelled turn. */
  cancel: () => void;
  /** "New conversation": stops any request and forgets the turns and the session. */
  reset: () => void;
  loading: boolean;
  conversation: RagConversation;
}

/**
 * The thread `<RagChat>` shows (ticket 70, D-120), on top of `useRagQuery`, which keeps the
 * deadline, cancel and unmount rules. The backend keeps the conversation's memory; this hook keeps
 * the session id and the turns, in memory only (`conversation.ts` says why).
 *
 * A reset bumps a generation counter, so an answer still in flight when the reader starts a new
 * conversation is dropped instead of landing in the new, empty thread.
 */
export function useRagConversation(
  client: RagClient,
  timeoutMs: number = RAG_QUERY_TIMEOUT_MS
): UseRagConversationResult {
  const { ask: askOnce, cancel, loading } = useRagQuery(client, timeoutMs);
  const [conversation, setConversation] = useState<RagConversation>(NEW_CONVERSATION);
  /** The latest conversation, read at ask time: a quick second question still sees the newest session. */
  const latest = useRef<RagConversation>(NEW_CONVERSATION);
  const generation = useRef(0);

  const ask = useCallback(
    async (text: string) => {
      const started = generation.current;
      const { sessionId } = latest.current;
      const next = await askOnce(text, sessionId ? { sessionId } : undefined);
      if (!next || started !== generation.current) return null;
      latest.current = addTurn(latest.current, text, next);
      setConversation(latest.current);
      return next;
    },
    [askOnce]
  );

  const reset = useCallback(() => {
    generation.current += 1;
    latest.current = NEW_CONVERSATION;
    cancel();
    setConversation(NEW_CONVERSATION);
  }, [cancel]);

  return { ask, cancel, reset, loading, conversation };
}

export type UseRagFeedbackState = 'idle' | 'sending' | 'sent' | 'error';

export interface UseRagFeedbackResult {
  submit: (input: RagFeedbackInput) => Promise<void>;
  state: UseRagFeedbackState;
}

/**
 * Drives a single `RagClient.submitFeedback()` call and tracks its lifecycle state.
 *
 * Feedback gets the unmount half of the same treatment as `useRagQuery` (abort the post, set no
 * state afterwards) but no deadline: a report that takes a while is still worth landing, and
 * there is no spinner blocking the user on it.
 */
export function useRagFeedback(client: RagClient): UseRagFeedbackResult {
  const [state, setState] = useState<UseRagFeedbackState>('idle');
  const inFlight = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      inFlight.current?.abort(RAG_CANCEL_ABORT_REASON);
      inFlight.current = null;
    };
  }, []);

  const submit = useCallback(
    async (input: RagFeedbackInput) => {
      inFlight.current?.abort(RAG_CANCEL_ABORT_REASON);
      const controller = new AbortController();
      inFlight.current = controller;

      setState('sending');
      try {
        const { ok } = await client.submitFeedback(input, { signal: controller.signal });
        if (!mounted.current || controller.signal.aborted) return;
        setState(ok ? 'sent' : 'error');
      } finally {
        if (inFlight.current === controller) inFlight.current = null;
      }
    },
    [client]
  );

  return { submit, state };
}
