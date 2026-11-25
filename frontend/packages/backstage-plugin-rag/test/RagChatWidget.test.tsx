// The floating "Ask the docs" widget (D-90): a Fab that opens a right-hand panel with `<RagChat>`.
// Everything below the Backstage API fakes is real: the widget, the theme bridge, `useRagClient`,
// `RagClient` and `@rag/chat-ui`. The tests pin what a user can feel and read.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/query-response.json';
import { DISCOVERY_ORIGIN, json, renderInTheme, setUpBackstage, type FetchCall } from './backstage-fakes.js';
import { GUARDRAIL_BLOCK_TEXT } from '@rag/chat-core';
import { RagChatWidget } from '../src/components/RagChatWidget/index.js';

vi.mock('@backstage/core-plugin-api', async (importOriginal) => {
  const { fakeUseApi } = await import('./backstage-fakes.js');
  return { ...(await importOriginal<object>()), useApi: fakeUseApi };
});

const NO_NETWORK_ADVICE = /VPN|office network|allowlist/i;

function mountWidget(respond: (call: FetchCall) => Response | Promise<Response>) {
  const backstage = setUpBackstage({ respond });
  renderInTheme(<RagChatWidget />);
  return backstage;
}

async function openPanel() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Ask the docs' }));
  return { user, panel: await screen.findByRole('dialog', { name: 'Ask the docs' }) };
}

/** Opens the panel, asks a question and waits for the answer area to settle. */
async function ask(respond: (call: FetchCall) => Response | Promise<Response>) {
  const backstage = mountWidget(respond);
  const { user, panel } = await openPanel();
  await user.type(within(panel).getByRole('textbox', { name: /ask a question/i }), 'how do I roll back?');
  await user.keyboard('{Enter}');
  await waitFor(() => expect(within(panel).queryByText(/Thinking/)).toBeNull());
  return { ...backstage, user, panel };
}

describe('RagChatWidget: open and close', () => {
  it('shows a closed Fab that names its panel and opens it on click', async () => {
    mountWidget(() => json(404, {}));
    const fab = screen.getByRole('button', { name: 'Ask the docs' });
    expect(fab.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('dialog')).toBeNull();

    const { panel } = await openPanel();

    expect(fab.getAttribute('aria-expanded')).toBe('true');
    expect(fab.getAttribute('aria-controls')).toBe(panel.id);
    expect(within(panel).getByRole('heading', { name: 'Ask the docs' })).toBeTruthy();
  });

  it('moves focus to the question field when the panel opens', async () => {
    mountWidget(() => json(404, {}));
    const { panel } = await openPanel();
    const field = within(panel).getByRole('textbox', { name: /ask a question/i });
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it('closes on Esc and gives focus back to the Fab', async () => {
    mountWidget(() => json(404, {}));
    const { user } = await openPanel();

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const fab = screen.getByRole('button', { name: 'Ask the docs' });
    expect(fab.getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(document.activeElement).toBe(fab));
  });

  it('closes from the close button and keeps the answer for the next open', async () => {
    const { user, panel } = await ask(() => json(200, fixture));
    expect(within(panel).getByText('Release runbook')).toBeTruthy();

    await user.click(within(panel).getByRole('button', { name: 'Close Ask the docs' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const reopened = (await openPanel()).panel;
    expect(within(reopened).getByText('Release runbook')).toBeTruthy();
  });
});

describe('RagChatWidget: answers', () => {
  it('shows a grounded answer with its citation and the index line', async () => {
    const { panel } = await ask(() => json(200, fixture));

    expect(within(panel).getByText('deploy revert')).toBeTruthy();
    expect(within(panel).getByRole('link', { name: 'Release runbook' }).getAttribute('href')).toBe(
      'https://docs.example.com/release'
    );
    expect(within(panel).getByText(/^Index updated /)).toBeTruthy();
  });

  it('shows a Refusal as its own surface, not as an answer', async () => {
    const { panel } = await ask(() => json(200, { ...fixture, refused: true, answer: '', citations: [] }));

    expect(within(panel).getByText("Couldn't find a grounded answer")).toBeTruthy();
    expect(panel.querySelector('.rag-chat__refusal')).not.toBeNull();
    expect(panel.querySelector('.rag-chat__answer')).toBeNull();
  });

  it('shows a guardrail block under its own title, in the refusal surface', async () => {
    const { panel } = await ask(() =>
      json(200, { ...fixture, refused: true, answer: GUARDRAIL_BLOCK_TEXT, citations: [] })
    );

    expect(within(panel).getByText('Outside what I can answer')).toBeTruthy();
    expect(within(panel).getByText(GUARDRAIL_BLOCK_TEXT)).toBeTruthy();
    expect(within(panel).queryByText("Couldn't find a grounded answer")).toBeNull();
    expect(panel.querySelector('.rag-chat__refusal')).not.toBeNull();
  });

  it('warns when the index is stale or partial', async () => {
    const index = { updatedAt: '2026-11-10T09:00:00Z', stale: true, partial: true };
    const { panel } = await ask(() => json(200, { ...fixture, index }));

    expect(within(panel).getByText(/The index may be out of date/)).toBeTruthy();
    expect(within(panel).getByText('Some sources could not be updated.')).toBeTruthy();
  });
});

// Ticket 70 (D-120): the widget keeps a conversation. A follow-up sends the session the last answer
// returned to the backend plugin, which forwards it; "New conversation" starts again.
describe('RagChatWidget: conversation', () => {
  const sessionHeader = (call: FetchCall | undefined) =>
    (call?.init?.headers as Record<string, string> | undefined)?.['x-rag-session-id'];

  it('sends a follow-up in the same session and keeps both turns in the panel', async () => {
    const { calls, user, panel } = await ask(() => json(200, { ...fixture, sessionId: 'sess-1' }));
    await user.type(within(panel).getByRole('textbox', { name: /ask a question/i }), 'and on staging?');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(panel.querySelectorAll('.rag-chat__question')).toHaveLength(2));

    expect(calls.map((c) => c.url)).toEqual([`${DISCOVERY_ORIGIN}/api/rag/query`, `${DISCOVERY_ORIGIN}/api/rag/query`]);
    expect(sessionHeader(calls[0])).toBeUndefined();
    expect(sessionHeader(calls[1])).toBe('sess-1');
  });

  it('"New conversation" empties the panel and the next question starts a new session', async () => {
    const { calls, user, panel } = await ask(() => json(200, { ...fixture, sessionId: 'sess-1' }));
    await user.click(within(panel).getByRole('button', { name: 'New conversation' }));
    expect(panel.querySelector('.rag-chat__question')).toBeNull();

    await user.type(within(panel).getByRole('textbox', { name: /ask a question/i }), 'something else');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(sessionHeader(calls[1])).toBeUndefined();
  });
});

describe('RagChatWidget: related pages', () => {
  const related = [
    { title: 'SRE-204', url: 'https://wiki.example.com/sre-204' },
    { title: 'Runbook 7', url: 'https://wiki.example.com/rb-7' },
  ];

  it('lists related pages as links under a labelled list', async () => {
    const { panel } = await ask(() => json(200, { ...fixture, related }));

    const list = within(panel).getByRole('list', { name: 'Related pages' });
    expect(within(list).getByRole('link', { name: 'SRE-204' }).getAttribute('href')).toBe(related[0]!.url);
    expect(within(list).getByRole('link', { name: 'Runbook 7' }).getAttribute('href')).toBe(related[1]!.url);
  });

  it('shows no related section when there are none', async () => {
    const { panel } = await ask(() => json(200, { ...fixture, related: [] }));
    expect(within(panel).queryByText('Related pages')).toBeNull();
  });
});

describe('RagChatWidget: errors in Backstage words', () => {
  it('shows a spent daily cap (429 cost/over-cap) as a limit, with the API sentence', async () => {
    const body = { error: 'The daily question limit is reached. Try again tomorrow.', kind: 'cost/over-cap' };
    const { panel } = await ask(() => json(429, body));

    const alert = within(panel).getByRole('alert');
    expect(within(alert).getByText('Daily limit reached')).toBeTruthy();
    expect(within(alert).getByText(body.error)).toBeTruthy();
  });

  it('shows the kill switch (429 cost/kill-switch) as "Service paused", not as the daily limit', async () => {
    const body = {
      error: 'This service has been paused by an operator and is not answering questions right now.',
      kind: 'cost/kill-switch',
    };
    const { panel } = await ask(() => json(429, body));

    const alert = within(panel).getByRole('alert');
    expect(within(alert).getByText('Service paused')).toBeTruthy();
    expect(within(alert).queryByText('Daily limit reached')).toBeNull();
    expect(within(alert).getByText(body.error)).toBeTruthy();
  });

  it('shows a pause (503 freshness/paused) with its own title and the index line', async () => {
    const body = {
      error: 'Answering is paused while the index is checked.',
      kind: 'freshness/paused',
      index: { updatedAt: '2026-11-18T09:00:00Z', stale: false, partial: false },
    };
    const { panel } = await ask(() => json(503, body));

    const alert = within(panel).getByRole('alert');
    expect(within(alert).getByText('Answering is paused')).toBeTruthy();
    expect(within(alert).queryByText('Daily limit reached')).toBeNull();
    expect(within(alert).getByText(body.error)).toBeTruthy();
    expect(within(alert).getByText(/^Index updated /)).toBeTruthy();
  });

  // Backstage's own 401/403 body is `{ error: { name, message } }`: `error` is an object, so the
  // client treats it as bodiless and the view-model words it (D-89).
  it.each([
    [401, { error: { name: 'AuthenticationError', message: 'Missing credentials' } }],
    [403, { error: { name: 'NotAllowedError', message: 'Forbidden' } }],
  ])('shows a refused %i as "Access refused" with sign-in and access advice', async (status, body) => {
    const { panel } = await ask(() => json(status, body));

    const alert = within(panel).getByRole('alert');
    expect(within(alert).getByText('Access refused')).toBeTruthy();
    expect(alert.textContent).toContain('sign in again and retry');
    expect(alert.textContent).toContain('check access to Ask the docs');
    expect(alert.textContent).not.toMatch(NO_NETWORK_ADVICE);
  });

  it('shows a network failure as something went wrong', async () => {
    const { panel } = await ask(() => {
      throw new TypeError('Failed to fetch');
    });

    const alert = within(panel).getByRole('alert');
    expect(within(alert).getByText('Something went wrong')).toBeTruthy();
    expect(alert.textContent).not.toMatch(NO_NETWORK_ADVICE);
  });

  it.each([
    ['answer', () => json(200, fixture)],
    ['refusal', () => json(200, { ...fixture, refused: true, answer: '', citations: [] })],
    ['cap', () => json(429, { error: 'Limit reached.', kind: 'cost/over-cap' })],
    ['pause', () => json(503, { error: 'Paused.', kind: 'freshness/paused' })],
    ['401', () => json(401, { error: { name: 'AuthenticationError', message: 'x' } })],
    ['403', () => new Response('Forbidden', { status: 403 })],
    ['network', () => Promise.reject(new TypeError('Failed to fetch'))],
  ] as const)('gives no VPN, office network or allowlist advice (%s)', async (_state, respond) => {
    const { panel } = await ask(respond);
    expect(panel.textContent).not.toMatch(NO_NETWORK_ADVICE);
  });
});
