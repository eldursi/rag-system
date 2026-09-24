// First tests for the Backstage leg.
//
// This package had NO test script at all - build, pack:check, prepack, typecheck - which is why
// three accessibility defects lived here unnoticed: an index hidden from screen readers, an input
// that dropped focus on submit, and a live region that announced nothing while a request ran.
// It is also the leg that will actually face users through Backstage SSO.
//
// These pin behaviour a user can feel, not markup. `useRagClient` is mocked because it reaches
// Backstage's api registry (config/discovery/fetch); everything below the mock is the real
// component, the real `useRagQuery`, and the real `RagClient`.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RagClient } from '@rag/chat-core';
import type { RagAnswer } from '@rag/chat-core';
import { AskDocs } from '../src/components/AskDocs/AskDocs.js';

// `vi.mock` is hoisted above the imports, so a plain static import of AskDocs still gets the
// mocked hook - no dynamic import, and no disable comment for a rule this workspace does not load.
const client = vi.hoisted(() => ({ current: null as RagClient | null }));
vi.mock('../src/hooks/useRagClient.js', () => ({ useRagClient: () => client.current }));

const answer: RagAnswer = {
  answer: 'Roll back with **`deploy revert`**.',
  citations: [
    { title: 'Release runbook', sourceUri: 'https://docs.example.com/release', snippet: 'Revert the release.' },
  ],
  refused: false,
  degraded: false,
  contextUsagePercent: 50,
  lane: 'simple',
  latencyMs: 120,
  traceId: 'trace-1',
};

function mountWith(handler: () => Promise<Response>) {
  const fetchImpl = (async () => handler()) as unknown as typeof fetch;
  client.current = new RagClient({ apiBaseUrl: 'https://api.example.test', fetchImpl });
  render(<AskDocs />);
  return screen.getByLabelText(/ask a question/i);
}

const ok = () =>
  Promise.resolve(
    new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } }),
  );

describe('AskDocs (Backstage leg)', () => {
  it('announces that a search started, so a screen reader is not left silent', async () => {
    let release: (r: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    const input = mountWith(() => pending);

    await userEvent.type(input, 'how do I roll back a deploy?');
    fireEvent.keyDown(input, { key: 'Enter' });

    // The live region must carry TEXT. A CircularProgress outside it announces nothing.
    const live = await waitFor(() => {
      const el = document.querySelector('[aria-live="polite"]');
      if (!el?.textContent?.trim()) throw new Error('live region is empty while loading');
      return el;
    });
    expect(live.textContent).toContain('Searching the docs');

    await act(async () => { release(await ok()); });
    await waitFor(() => expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain('deploy revert'));
  });

  it('keeps the question focused and readable while the request is in flight', async () => {
    let release: (r: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    const input = mountWith(() => pending) as HTMLTextAreaElement;

    await userEvent.type(input, 'how do I roll back a deploy?');
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(input.readOnly).toBe(true));
    expect(input.disabled, 'a disabled field cannot hold focus').toBe(false);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('how do I roll back a deploy?');

    await act(async () => { release(await ok()); });
  });

  it('does not submit when Enter confirms an IME candidate', async () => {
    let calls = 0;
    const input = mountWith(() => { calls += 1; return ok(); });

    await userEvent.type(input, 'ログイン');
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    // Flush first: `ask()` reaches fetch through a microtask, so asserting the absence of a call
    // synchronously would pass with or without the guard.
    await act(async () => { await Promise.resolve(); });
    expect(calls, 'an IME confirmation is not a question').toBe(0);

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(calls).toBe(1));
  });

  it('numbers each citation for a screen reader', async () => {
    const input = mountWith(ok);
    await userEvent.type(input, 'how do I roll back a deploy?');
    fireEvent.keyDown(input, { key: 'Enter' });

    // The index used to carry aria-hidden="true", leaving a screen-reader user with an unnumbered
    // list of titles and no way to map a claim in the answer back to its source.
    const marker = await waitFor(() => {
      const el = [...document.querySelectorAll('span')].find((s) => s.textContent?.trim() === '[1]');
      if (!el) throw new Error('citation index not rendered');
      return el;
    });
    expect(marker.getAttribute('aria-hidden'), 'the number must be announced').toBeNull();
  });
});
