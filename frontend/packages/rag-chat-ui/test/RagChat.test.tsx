import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GUARDRAIL_BLOCK_TEXT, RagClient, RAG_QUERY_TIMEOUT_MS } from '@rag/chat-core';
import type { RagAnswer } from '@rag/chat-core';
import { RagChat } from '../src/index.js';

interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeClient(
  handler: (call: RecordedCall) => Response
): { client: RagClient; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: RecordedCall = { url: String(input), init };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  const client = new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl });
  return { client, calls };
}

const groundedAnswer: RagAnswer = {
  answer: 'The sky is blue because of **Rayleigh scattering**.',
  citations: [
    {
      title: 'Sky FAQ',
      sourceUri: 'https://docs.example.com/sky',
      snippet: 'Blue light scatters more than red light.',
      modifiedAt: Date.parse('2026-01-01T00:00:00Z') / 1000, // epoch SECONDS, matching the backend contract
    },
  ],
  refused: false,
  degraded: false,
  contextUsagePercent: 42,
  lane: 'answer',
  latencyMs: 250,
  traceId: 'trace-grounded-1',
};

const refusalAnswer: RagAnswer = {
  answer: '',
  citations: [],
  refused: true,
  degraded: false,
  contextUsagePercent: 0,
  lane: 'answer',
  latencyMs: 120,
  traceId: 'trace-refused-1',
};

async function askQuestion(question: string): Promise<void> {
  const user = userEvent.setup();
  await user.type(screen.getByRole('textbox', { name: /ask a question/i }), question);
  await user.keyboard('{Enter}');
}

describe('<RagChat>', () => {
  // D-90: a host (the Backstage theme bridge) themes the component by setting the documented
  // `--rag-chat-*` custom properties on the `.rag-chat` root itself.
  it('puts a host style, such as --rag-chat-* theme variables, on the .rag-chat root', () => {
    const { client } = makeClient(() => jsonResponse(404, {}));

    const { container } = render(
      <RagChat client={client} style={{ '--rag-chat-accent': '#123456' } as React.CSSProperties} />
    );

    const root = container.querySelector<HTMLElement>('.rag-chat');
    expect(root?.style.getPropertyValue('--rag-chat-accent')).toBe('#123456');
  });

  it('renders a grounded answer with its citation after asking a question', async () => {
    const { client } = makeClient((call) =>
      call.url.endsWith('/query') ? jsonResponse(200, groundedAnswer) : jsonResponse(404, {})
    );

    render(<RagChat client={client} />);
    await askQuestion('why is the sky blue?');

    expect(await screen.findByText(/Rayleigh scattering/)).toBeInTheDocument();
    expect(screen.getByText('Sky FAQ')).toBeInTheDocument();
    // D-119: a card shows only its link; there is no snippet, no date and no footer chips.
    expect(screen.queryByText(/Blue light scatters more/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Updated/)).not.toBeInTheDocument();
    expect(screen.queryByText(/trace:|% context|\d+ms/)).not.toBeInTheDocument();
    expect(document.querySelector('.rag-chat__meta')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sky FAQ' })).toHaveAttribute(
      'href',
      'https://docs.example.com/sky'
    );
  });

  it('shows related pages as plain links under a labelled list, and nothing when there are none', async () => {
    const withRelated: RagAnswer = {
      ...groundedAnswer,
      related: [{ title: 'SRE-204', url: 'https://wiki.example.com/sre-204' }],
    };
    const { client } = makeClient(() => jsonResponse(200, withRelated));
    const { unmount } = render(<RagChat client={client} />);
    await askQuestion('SRE-204?');

    const list = await screen.findByRole('list', { name: 'Related pages' });
    const link = within(list).getByRole('link', { name: 'SRE-204' });
    expect(link.getAttribute('href')).toBe('https://wiki.example.com/sre-204');
    expect(list.textContent).toBe('SRE-204');
    unmount();

    const { client: plain } = makeClient(() => jsonResponse(200, groundedAnswer));
    render(<RagChat client={plain} />);
    await askQuestion('why?');
    await screen.findByText(/Rayleigh scattering/);
    expect(screen.queryByText('Related pages')).toBeNull();
  });

  it('shows the title "Outside what I can answer" for a guardrail block, in the refusal surface', async () => {
    const { client } = makeClient((call) =>
      call.url.endsWith('/query')
        ? jsonResponse(200, { ...refusalAnswer, answer: GUARDRAIL_BLOCK_TEXT })
        : jsonResponse(404, {})
    );

    render(<RagChat client={client} />);
    await askQuestion('what is my colleague paid');

    expect(await screen.findByText('Outside what I can answer')).toBeInTheDocument();
    expect(screen.getByText(GUARDRAIL_BLOCK_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(/couldn.t find a grounded answer/i)).not.toBeInTheDocument();
    expect(document.querySelector('.rag-chat__refusal')).toBeInTheDocument();
  });

  it('renders a visually distinct refusal surface instead of a normal answer bubble', async () => {
    const { client } = makeClient((call) =>
      call.url.endsWith('/query') ? jsonResponse(200, refusalAnswer) : jsonResponse(404, {})
    );

    render(<RagChat client={client} />);
    await askQuestion('something totally ungrounded');

    expect(await screen.findByText(/couldn.t find a grounded answer/i)).toBeInTheDocument();
    // The refusal surface is a distinct container, not the normal answer bubble.
    expect(document.querySelector('.rag-chat__refusal')).toBeInTheDocument();
    expect(document.querySelector('.rag-chat__answer')).not.toBeInTheDocument();
  });

  it('reports a problem: down-vote with a comment calls submitFeedback with the right payload', async () => {
    const { client, calls } = makeClient((call) => {
      if (call.url.endsWith('/query')) return jsonResponse(200, groundedAnswer);
      if (call.url.endsWith('/feedback')) return jsonResponse(200, { ok: true });
      return jsonResponse(404, {});
    });

    render(<RagChat client={client} />);
    await askQuestion('why is the sky blue?');
    await screen.findByText(/Rayleigh scattering/);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /report a problem/i }));
    await user.type(screen.getByLabelText(/what went wrong/i), 'wrong citation');
    await user.click(screen.getByRole('button', { name: /^submit$/i }));

    expect(await screen.findByText(/thanks.+reported/i)).toBeInTheDocument();

    const feedbackCall = calls.find((c) => c.url.endsWith('/feedback'));
    expect(feedbackCall).toBeDefined();
    expect(JSON.parse(String(feedbackCall?.init?.body))).toEqual({
      traceId: 'trace-grounded-1',
      verdict: 'down',
      comment: 'wrong citation',
    });
  });

  it('reports a problem: the category is optional and lists the 4 owner labels', async () => {
    const { client } = makeClient((call) =>
      call.url.endsWith('/query') ? jsonResponse(200, groundedAnswer) : jsonResponse(200, { ok: true })
    );

    render(<RagChat client={client} />);
    await askQuestion('why is the sky blue?');
    await screen.findByText(/Rayleigh scattering/);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /report a problem/i }));

    const select = screen.getByLabelText(/category/i) as HTMLSelectElement;
    expect(select.value).toBe('');
    const options = Array.from(select.options).filter((o) => o.value !== '');
    expect(options.map((o) => o.textContent)).toEqual([
      'Not factually correct',
      'Outdated',
      'Missing source',
      'Other',
    ]);
    expect(options.map((o) => o.value)).toEqual(['not-factually-correct', 'outdated', 'missing-source', 'other']);
  });

  it('reports a problem: a chosen category goes into the feedback payload', async () => {
    const { client, calls } = makeClient((call) => {
      if (call.url.endsWith('/query')) return jsonResponse(200, groundedAnswer);
      return jsonResponse(200, { ok: true });
    });

    render(<RagChat client={client} />);
    await askQuestion('why is the sky blue?');
    await screen.findByText(/Rayleigh scattering/);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /report a problem/i }));
    await user.selectOptions(screen.getByLabelText(/category/i), 'Outdated');
    await user.click(screen.getByRole('button', { name: /^submit$/i }));

    expect(await screen.findByText(/thanks.+reported/i)).toBeInTheDocument();
    const feedbackCall = calls.find((c) => c.url.endsWith('/feedback'));
    expect(JSON.parse(String(feedbackCall?.init?.body))).toEqual({
      traceId: 'trace-grounded-1',
      verdict: 'down',
      category: 'outdated',
    });
  });

  it('reports a problem: thumbs-up submits verdict "up" immediately', async () => {
    const { client, calls } = makeClient((call) => {
      if (call.url.endsWith('/query')) return jsonResponse(200, groundedAnswer);
      if (call.url.endsWith('/feedback')) return jsonResponse(200, { ok: true });
      return jsonResponse(404, {});
    });

    render(<RagChat client={client} />);
    await askQuestion('why is the sky blue?');
    await screen.findByText(/Rayleigh scattering/);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /this answer was helpful/i }));

    expect(await screen.findByText(/thanks.+reported/i)).toBeInTheDocument();
    const feedbackCall = calls.find((c) => c.url.endsWith('/feedback'));
    expect(JSON.parse(String(feedbackCall?.init?.body))).toEqual({
      traceId: 'trace-grounded-1',
      verdict: 'up',
    });
  });
});

/**
 * A hung `/query` used to leave the form disabled on "Asking…" with no way out, and an abort was
 * reported to the user as an indistinguishable "network error". These pin the user-visible half
 * of the fix: an escape hatch while loading, and copy that says which of the two happened.
 */
describe('<RagChat> when a request does not come back', () => {
  /** A fetch that hangs until its signal fires, like a real request to a wedged backend. */
  function hangingClient(): { client: RagClient; signals: AbortSignal[] } {
    const signals: AbortSignal[] = [];
    const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) => {
      const signal = init?.signal;
      if (signal) signals.push(signal);
      return new Promise<Response>((_resolve, reject) => {
        if (!signal) return;
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }) as typeof fetch;
    return { client: new RagClient({ apiBaseUrl: 'https://api.example.com', fetchImpl }), signals };
  }

  function typeAndSubmit(question: string): void {
    const textarea = screen.getByRole('textbox', { name: /ask a question/i });
    fireEvent.change(textarea, { target: { value: question } });
    fireEvent.submit(textarea.closest('form') as HTMLFormElement);
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives up at the deadline and explains that it timed out', async () => {
    vi.useFakeTimers();
    const { client } = hangingClient();
    render(<RagChat client={client} />);

    act(() => typeAndSubmit('why is the sky blue?'));
    expect(screen.getByRole('button', { name: 'Asking…' })).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(RAG_QUERY_TIMEOUT_MS);
      // Let the aborted request walk the rest of its promise chain into React state.
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/no response after/i);
    expect(alert).toHaveTextContent(/35 seconds/);
    // The form is usable again, rather than stuck disabled.
    expect(screen.getByRole('button', { name: 'Ask' })).toBeEnabled();
  });

  it('offers a stop control while loading and reports a cancellation as a cancellation', async () => {
    const { client, signals } = hangingClient();
    render(<RagChat client={client} />);

    act(() => typeAndSubmit('why is the sky blue?'));
    await waitFor(() => expect(signals).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: /stop/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/cancel/i);
    expect(alert).not.toHaveTextContent(/no response after/i);
    expect(screen.getByRole('button', { name: 'Ask' })).toBeEnabled();
  });

  it('shows no stop control when nothing is in flight', () => {
    const { client } = makeClient(() => jsonResponse(200, groundedAnswer));
    render(<RagChat client={client} />);
    expect(screen.queryByRole('button', { name: /stop/i })).not.toBeInTheDocument();
  });

  it('aborts the in-flight request when the page navigates away mid-query', async () => {
    const { client, signals } = hangingClient();
    const { unmount } = render(<RagChat client={client} />);

    act(() => typeAndSubmit('why is the sky blue?'));
    await waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]?.aborted).toBe(false);

    unmount();

    expect(signals[0]?.aborted).toBe(true);
  });
});

// Three defects a linter would have caught, if the frontend had one. Each test fails against the
// code as it was, and each pins a property a user can feel rather than an implementation detail.
describe('RagChat: input handling a keyboard or screen-reader user depends on', () => {
  it('does not submit when Enter confirms an IME candidate', async () => {
    const { client, calls } = makeClient(() => jsonResponse(200, groundedAnswer));
    render(<RagChat client={client} />);
    const input = screen.getByLabelText('Ask a question');

    await userEvent.type(input, 'ログイン');
    // The IME's own Enter. Indistinguishable from a submit without `isComposing`, so a CJK user
    // choosing the first candidate of their question used to fire the query half-typed - and pay
    // a daily-cap unit for it.
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    // Flush microtasks first. `ask()` reaches fetch asynchronously, so asserting the absence of a
    // call synchronously here passes whether or not the guard exists - which is exactly what the
    // first version of this test did, and the mutation run caught it.
    await act(async () => { await Promise.resolve(); });
    expect(calls, 'an IME confirmation is not a question').toHaveLength(0);

    // The same key, once composition has ended, must still submit - so the guard cannot be
    // "fixed" by simply never submitting on Enter.
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(calls).toHaveLength(1));
  });

  it('keeps the question focused and readable while the request is in flight', async () => {
    let release: (r: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    const { client } = makeClient(() => pending as unknown as Response);
    render(<RagChat client={client} />);
    const input = screen.getByLabelText('Ask a question') as HTMLTextAreaElement;

    await userEvent.type(input, 'how do I roll back a deploy?');
    fireEvent.keyDown(input, { key: 'Enter' });

    // `disabled` would have dropped focus to <body> for up to 35 seconds: no way to re-read or
    // copy your own question, and nothing for a screen reader to return to.
    await waitFor(() => expect(input.readOnly).toBe(true));
    expect(input.disabled, 'a disabled field cannot hold focus').toBe(false);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('how do I roll back a deploy?');

    await act(async () => { release(jsonResponse(200, groundedAnswer)); });
  });

  it('numbers each citation for a screen reader without adding a dead tab stop', async () => {
    const { client } = makeClient(() => jsonResponse(200, groundedAnswer));
    render(<RagChat client={client} />);
    const input = screen.getByLabelText('Ask a question');
    await userEvent.type(input, 'why is the sky blue?');
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText(/Rayleigh scattering/);

    // The marker used to be a <button> with no onClick, so every answer added N focusable stops
    // that did nothing when activated. The only buttons here are the ones that act.
    for (const button of screen.getAllByRole('button')) {
      expect(button.className, 'the citation marker must not be a button').not.toContain('citation-marker');
    }
    // Still announced, though: the answer cites sources as [1], so hiding the number would leave
    // a screen-reader user unable to map a claim to its source.
    const marker = document.querySelector('.rag-chat__citation-marker');
    expect(marker, 'the number is still rendered').not.toBeNull();
    expect(marker?.getAttribute('aria-hidden'), 'not interactive is not the same as not readable').toBeNull();
    expect(marker?.textContent?.trim()).toBe('1');
  });
});

describe('<RagChat> index age (D-78)', () => {
  const index = (over = {}) => ({ updatedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(), stale: false, partial: false, ...over });
  const askWith = async (body: unknown, status = 200) => {
    const { client } = makeClient(() => jsonResponse(status, body));
    render(<RagChat client={client} />);
    await askQuestion('why is the sky blue?');
  };

  it('shows the age and no warning for a fresh index', async () => {
    await askWith({ ...groundedAnswer, index: index() });
    expect(await screen.findByText('Index updated 3 hours ago')).toBeTruthy();
    expect(screen.queryByText(/may be out of date/)).toBeNull();
    expect(screen.queryByText(/could not be updated/)).toBeNull();
  });

  it('shows a visible warning for a stale index', async () => {
    await askWith({ ...groundedAnswer, index: index({ stale: true }) });
    expect(await screen.findByText(/The index may be out of date/)).toBeTruthy();
  });

  it('shows the partial warning', async () => {
    await askWith({ ...groundedAnswer, index: index({ partial: true }) });
    expect(await screen.findByText('Some sources could not be updated.')).toBeTruthy();
  });

  it('shows the index on a refusal', async () => {
    await askWith({ ...refusalAnswer, index: index() });
    expect(await screen.findByText('Index updated 3 hours ago')).toBeTruthy();
  });

  it('shows the age under a paused error', async () => {
    await askWith({ error: 'Answering is paused.', kind: 'freshness/paused', index: index() }, 503);
    expect(await screen.findByText('Answering is paused.')).toBeTruthy();
    expect(screen.getByText('Index updated 3 hours ago')).toBeTruthy();
  });
});

// Ticket 70 (D-120): continuing a conversation. The thread keeps every turn; a follow-up sends
// back the session; "New conversation" starts again.
describe('<RagChat> conversation thread (ticket 70)', () => {
  const sessionHeader = (call: RecordedCall | undefined) =>
    (call?.init?.headers as Record<string, string> | undefined)?.['x-rag-session-id'];

  it('keeps earlier turns on screen and continues the session with a follow-up', async () => {
    const { client, calls } = makeClient((call) =>
      call.url.endsWith('/query')
        ? jsonResponse(200, { ...groundedAnswer, sessionId: 'sess-1', traceId: `trace-${calls.length}` })
        : jsonResponse(404, {})
    );
    render(<RagChat client={client} />);

    await askQuestion('why is the sky blue?');
    // The trace badge is gone (D-119): wait for answer 1 to be in the thread instead.
    await waitFor(() => expect(screen.getAllByText(/Rayleigh scattering/)).toHaveLength(1));
    await askQuestion('and at sunset?');
    // The trace badge is gone (D-119): wait for answer 2 to be in the thread instead.
    await waitFor(() => expect(screen.getAllByText(/Rayleigh scattering/)).toHaveLength(2));

    // Both questions and both answers stay in the thread, in order.
    const questions = [...document.querySelectorAll('.rag-chat__question')].map((q) => q.textContent);
    expect(questions).toEqual(['why is the sky blue?', 'and at sunset?']);
    expect(screen.getAllByText(/Rayleigh scattering/)).toHaveLength(2);
    expect(sessionHeader(calls[0])).toBeUndefined();
    expect(sessionHeader(calls[1])).toBe('sess-1');
  });

  it('offers "New conversation" once there is a turn; it clears the thread and the session', async () => {
    const { client, calls } = makeClient(() => jsonResponse(200, { ...groundedAnswer, sessionId: 'sess-1' }));
    render(<RagChat client={client} />);
    expect(screen.queryByRole('button', { name: 'New conversation' })).not.toBeInTheDocument();

    await askQuestion('why is the sky blue?');
    await screen.findByText(/Rayleigh scattering/);
    await userEvent.setup().click(screen.getByRole('button', { name: 'New conversation' }));

    expect(screen.queryByText(/Rayleigh scattering/)).not.toBeInTheDocument();
    expect(document.querySelector('.rag-chat__question')).toBeNull();
    await askQuestion('something else');
    await screen.findByText(/Rayleigh scattering/);
    expect(sessionHeader(calls[1])).toBeUndefined();
  });
});
