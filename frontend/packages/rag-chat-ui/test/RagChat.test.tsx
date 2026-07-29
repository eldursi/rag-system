import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RagClient } from '@rag/chat-core';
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
  lane: 'exact',
  latencyMs: 250,
  traceId: 'trace-grounded-1',
};

const refusalAnswer: RagAnswer = {
  answer: '',
  citations: [],
  refused: true,
  degraded: false,
  contextUsagePercent: 0,
  lane: 'exact',
  latencyMs: 120,
  traceId: 'trace-refused-1',
};

async function askQuestion(question: string): Promise<void> {
  const user = userEvent.setup();
  await user.type(screen.getByRole('textbox', { name: /ask a question/i }), question);
  await user.keyboard('{Enter}');
}

describe('<RagChat>', () => {
  it('renders a grounded answer with its citation after asking a question', async () => {
    const { client } = makeClient((call) =>
      call.url.endsWith('/query') ? jsonResponse(200, groundedAnswer) : jsonResponse(404, {})
    );

    render(<RagChat client={client} />);
    await askQuestion('why is the sky blue?');

    expect(await screen.findByText(/Rayleigh scattering/)).toBeInTheDocument();
    expect(screen.getByText('Sky FAQ')).toBeInTheDocument();
    expect(screen.getByText(/Blue light scatters more/)).toBeInTheDocument();
    expect(screen.getByText('trace: trace-grounded-1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sky FAQ' })).toHaveAttribute(
      'href',
      'https://docs.example.com/sky'
    );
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
