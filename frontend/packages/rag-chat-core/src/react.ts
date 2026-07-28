/**
 * React hooks on top of `RagClient`. Kept in a separate entry point (`@rag/chat-core/react`)
 * so the base `@rag/chat-core` import has zero React dependency — non-React hosts (a Node
 * script, a different UI framework) can import the client without pulling React in.
 *
 * React itself is an optional peer dependency of `@rag/chat-core`; only importing from this
 * entry point requires it to be installed.
 */
import { useCallback, useState } from 'react';
import type { RagClient, RagQueryOptions } from './client.js';
import type { RagFeedbackInput, RagResult } from './types.js';

export interface UseRagQueryResult {
  ask: (text: string, opts?: RagQueryOptions) => Promise<void>;
  loading: boolean;
  result: RagResult | null;
}

/** Drives a single `RagClient.query()` call and tracks its loading/result state. */
export function useRagQuery(client: RagClient): UseRagQueryResult {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<RagResult | null>(null);

  const ask = useCallback(
    async (text: string, opts?: RagQueryOptions) => {
      setLoading(true);
      try {
        const next = await client.query(text, opts);
        setResult(next);
      } finally {
        setLoading(false);
      }
    },
    [client]
  );

  return { ask, loading, result };
}

export type UseRagFeedbackState = 'idle' | 'sending' | 'sent' | 'error';

export interface UseRagFeedbackResult {
  submit: (input: RagFeedbackInput) => Promise<void>;
  state: UseRagFeedbackState;
}

/** Drives a single `RagClient.submitFeedback()` call and tracks its lifecycle state. */
export function useRagFeedback(client: RagClient): UseRagFeedbackResult {
  const [state, setState] = useState<UseRagFeedbackState>('idle');

  const submit = useCallback(
    async (input: RagFeedbackInput) => {
      setState('sending');
      const { ok } = await client.submitFeedback(input);
      setState(ok ? 'sent' : 'error');
    },
    [client]
  );

  return { submit, state };
}
