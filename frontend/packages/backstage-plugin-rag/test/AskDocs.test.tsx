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
  // 'exact', not 'simple': the backend can only ever emit 'exact' or 'agentic'
  // (contracts/query-response.contract.json `reachableLanes`). This fixture previously used
  // 'simple', so every assertion below ran against a response shape /query cannot produce.
  lane: 'exact',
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

// D-30 named TWO render surfaces: "a partial /query body produced an answer whose `citations` was
// undefined, which both render surfaces dereference with no error boundary - a white screen."
// The standalone surface was rendered in a browser and proven on 2026-09-24. THIS one - the leg
// that actually ships into Backstage behind SSO - had four tests, all accessibility, and none
// covering the defect D-30 was about or any error the backend can return.
describe('AskDocs: a body the backend can really send', () => {
  const respond = (status: number, body: unknown) => () =>
    Promise.resolve(
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
    );

  /** The alert's title, matched exactly: the backend's message can contain the same words. */
  const exactly = (want: string) => (_: string, el: Element | null) =>
    el?.textContent?.trim() === want && !el.querySelector('*');

  const ask = async (handler: () => Promise<Response>) => {
    const input = mountWith(handler);
    await userEvent.type(input, 'how do I roll back a deploy?');
    fireEvent.keyDown(input, { key: 'Enter' });
  };

  it('renders an answer whose citations key is absent, instead of white-screening (D-30)', async () => {
    // The exact shape: a 200, an answer, and NO `citations` key at all. Before the fix this
    // surface dereferenced it with no error boundary.
    await ask(respond(200, { answer: 'A partial body with no citations key.', refused: false, lane: 'exact', traceId: 't-partial', latencyMs: 12 }));

    expect(await screen.findByText(/partial body with no citations key/i)).toBeTruthy();
    // Still interactive afterwards - a crashed React tree would have unmounted the input.
    expect(screen.getByLabelText(/ask a question/i)).toBeTruthy();
  });

  it('calls a freshness pause a pause, not a failure', async () => {
    // The backend's error body is { error, kind } - `toRagError` ignores a kind that arrives
    // without an `error` string, so this shape matters (see frontend/README.md).
    // D-75: the operator pause is the only freshness block; the stale-or-unknown kind is gone.
    await ask(respond(503, { error: 'answering is paused while source freshness is unverified', kind: 'freshness/paused' }));

    expect(await screen.findByText(exactly('Answering is paused'))).toBeTruthy();
    expect(screen.queryByText(/something went wrong/i), 'a deliberate pause is not a fault').toBeNull();
    // The operator-facing detail still reaches the user underneath the title.
    expect(screen.getByText(/source freshness is unverified/i)).toBeTruthy();
  });

  it('calls an exhausted daily cap a budget, not a failure', async () => {
    await ask(respond(429, { error: 'the daily question budget is used up', kind: 'cost/over-cap' }));

    expect(await screen.findByText(exactly('Daily limit reached'))).toBeTruthy();
    expect(screen.queryByText(/something went wrong/i), 'a budget is not a fault').toBeNull();
  });

  it('shows an honest refusal as a refusal rather than as an answer', async () => {
    await ask(respond(200, { answer: "I couldn't find that in the indexed documents.", refused: true, citations: [], lane: 'agentic', traceId: 't-refuse', latencyMs: 40 }));

    expect(await screen.findByText(/couldn't find that in the indexed documents/i)).toBeTruthy();
  });

  it('degrades an unrecognised error kind instead of throwing', async () => {
    // The backend may ship a new kind before this plugin is redeployed. That must degrade to the
    // generic title, not crash the panel - which is the one case where "Something went wrong" is
    // the RIGHT words.
    await ask(respond(500, { error: 'a kind this build has never seen', kind: 'future/not-yet-invented' }));

    expect(await screen.findByText(exactly('Something went wrong'))).toBeTruthy();
    expect(screen.getByLabelText(/ask a question/i)).toBeTruthy();
  });

  describe('index age (D-78)', () => {
    const index = (over = {}) => ({
      updatedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      stale: false,
      partial: false,
      ...over,
    });
    const askWith = async (body: unknown) => {
      const input = mountWith(() =>
        Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })),
      );
      await userEvent.type(input, 'how do I roll back a deploy?');
      fireEvent.keyDown(input, { key: 'Enter' });
    };

    it('shows the age and no warning for a fresh index', async () => {
      await askWith({ ...answer, index: index() });
      expect(await screen.findByText('Index updated 3 hours ago')).toBeTruthy();
      expect(screen.queryByText(/may be out of date/)).toBeNull();
    });

    it('shows a warning for a stale and for a partial index', async () => {
      await askWith({ ...answer, index: index({ stale: true, partial: true }) });
      expect(await screen.findByText(/The index may be out of date/)).toBeTruthy();
      expect(screen.getByText('Some sources could not be updated.')).toBeTruthy();
    });
  });
});
