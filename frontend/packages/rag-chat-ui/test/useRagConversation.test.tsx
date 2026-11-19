import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RagClient } from '@rag/chat-core';
import type { RagAnswer } from '@rag/chat-core';
import { useRagConversation } from '@rag/chat-core/react';

/**
 * `useRagConversation` (ticket 70, D-120): the thread both surfaces show. Each question sends back
 * the session the last answer ended in; "New conversation" forgets the turns and the session.
 * Timeout, cancel and unmount come from `useRagQuery`, pinned in `useRagQuery.test.tsx`.
 */

interface Call {
  text: string;
  sessionHeader: string | undefined;
}

function answer(traceId: string, sessionId?: string): RagAnswer {
  return {
    answer: `answer ${traceId}`,
    citations: [],
    refused: false,
    degraded: false,
    contextUsagePercent: 0,
    lane: 'agentic',
    latencyMs: 1,
    traceId,
    ...(sessionId ? { sessionId } : {}),
  };
}

/** Answers each `/query` with the next body in the list and records the session header it got. */
function scriptedClient(...bodies: RagAnswer[]): { client: RagClient; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ text: JSON.parse(String(init?.body)).text, sessionHeader: headers['x-rag-session-id'] });
    return new Response(JSON.stringify(bodies[calls.length - 1]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { client: new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl }), calls };
}

describe('useRagConversation', () => {
  it('sends no session on the first question, then the session the last answer returned', async () => {
    const { client, calls } = scriptedClient(answer('t-1', 's-1'), answer('t-2', 's-1'));
    const { result } = renderHook(() => useRagConversation(client));

    await act(async () => { await result.current.ask('when is the freeze?'); });
    await act(async () => { await result.current.ask('and for production?'); });

    expect(calls).toEqual([
      { text: 'when is the freeze?', sessionHeader: undefined },
      { text: 'and for production?', sessionHeader: 's-1' },
    ]);
    expect(result.current.conversation.turns.map((t) => t.question)).toEqual([
      'when is the freeze?',
      'and for production?',
    ]);
  });

  it('"New conversation" clears the turns and the session: the next question starts fresh', async () => {
    const { client, calls } = scriptedClient(answer('t-1', 's-1'), answer('t-2', 's-2'));
    const { result } = renderHook(() => useRagConversation(client));

    await act(async () => { await result.current.ask('first'); });
    act(() => { result.current.reset(); });
    expect(result.current.conversation.turns).toHaveLength(0);

    await act(async () => { await result.current.ask('unrelated'); });
    expect(calls[1]?.sessionHeader).toBeUndefined();
    expect(result.current.conversation.sessionId).toBe('s-2');
  });

  it('a reset while a question is in flight drops its late answer', async () => {
    let release: (r: Response) => void = () => {};
    const fetchImpl = (() => new Promise<Response>((resolve) => { release = resolve; })) as typeof fetch;
    const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });
    const { result } = renderHook(() => useRagConversation(client));

    let asked: Promise<void> = Promise.resolve();
    act(() => { asked = result.current.ask('slow question'); });
    act(() => { result.current.reset(); });
    await act(async () => {
      release(new Response(JSON.stringify(answer('late', 's-late')), { status: 200, headers: { 'content-type': 'application/json' } }));
      await asked;
    });

    expect(result.current.conversation).toEqual({ turns: [] });
    expect(result.current.loading).toBe(false);
  });
});
