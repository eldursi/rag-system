// The one answer view-model. Every display decision (refusal wording, which badges show, how a
// cap or pause reads) is made here; both render surfaces only draw the result.
import { describe, it, expect } from 'vitest';
import { toAnswerView, toErrorView } from '../src/answer-view.js';
import type { RagAnswer, RagError } from '../src/types.js';

const answer = (over: Partial<RagAnswer> = {}): RagAnswer => ({
  answer: 'Rotate the key monthly.',
  citations: [],
  refused: false,
  degraded: false,
  contextUsagePercent: 12,
  lane: 'agentic',
  latencyMs: 840,
  traceId: 'trace-1',
  ...over,
});

describe('toAnswerView: answer', () => {
  it('maps an answer to body, citations, badges and trace id', () => {
    const view = toAnswerView(
      answer({
        citations: [
          { title: ' Runbook ', sourceUri: 'https://docs.example.com/r', snippet: 'Step one.', modifiedAt: 1_700_000_000 },
          { sourceUri: 's3://corpus/x.md' },
          {},
        ],
      }),
    );
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.body).toBe('Rotate the key monthly.');
    expect(view.traceId).toBe('trace-1');
    expect(view.citations).toHaveLength(3);
    expect(view.citations[0]).toMatchObject({
      index: 1,
      label: 'Runbook',
      href: 'https://docs.example.com/r',
      snippet: 'Step one.',
    });
    expect(view.citations[0]?.freshness).toMatch(/2023/);
    // An s3:// URI is shown as text, never as a link.
    expect(view.citations[1]).toMatchObject({ index: 2, label: 's3://corpus/x.md', href: null });
    expect(view.citations[2]).toMatchObject({ index: 3, label: 'Source 3', snippet: null, freshness: null });
  });

  it('lists lane, context and latency badges, then the trace badge last', () => {
    const view = toAnswerView(answer());
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.badges).toEqual([
      { label: 'Multi-step search', tone: 'plain' },
      { label: '12% context', tone: 'plain' },
      { label: '840ms', tone: 'plain' },
      { label: 'trace: trace-1', tone: 'trace' },
    ]);
  });

  it('hides the lane badge for an unknown lane', () => {
    const view = toAnswerView(answer({ lane: 'unknown' }));
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.badges.map((b) => b.label)).toEqual(['12% context', '840ms', 'trace: trace-1']);
  });
});

describe('toAnswerView: degraded', () => {
  it('puts a warning "degraded" badge first', () => {
    const view = toAnswerView(answer({ degraded: true }));
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.badges[0]).toEqual({ label: 'degraded', tone: 'warning' });
  });
});

describe('toAnswerView: Refusal', () => {
  it('returns a distinct refusal view with the backend wording', () => {
    const view = toAnswerView(answer({ refused: true, answer: 'No source covers this.', citations: [{ title: 'x' }] }));
    expect(view).toEqual({
      kind: 'refusal',
      title: "Couldn't find a grounded answer",
      body: 'No source covers this.',
      traceId: 'trace-1',
    });
  });

  it('falls back to default wording when the refusal text is empty', () => {
    const view = toAnswerView(answer({ refused: true, answer: '' }));
    expect(view).toMatchObject({
      kind: 'refusal',
      body: 'This question could not be answered from the indexed corpus.',
    });
  });
});

describe('toErrorView', () => {
  const err = (kind: RagError['kind'], message = 'backend text'): RagError => ({ error: message, kind });

  it('cap: budget tone, daily limit title, backend sentence', () => {
    expect(toErrorView(err('cost/over-cap', 'Limit hit.'))).toEqual({
      tone: 'budget',
      title: 'Daily limit reached',
      message: 'Limit hit.',
    });
  });

  it('pause: paused tone', () => {
    expect(toErrorView(err('freshness/paused'))).toMatchObject({ tone: 'paused', title: 'Answering is paused' });
  });

  it('client abort kinds get purpose-written copy', () => {
    expect(toErrorView(err('cancelled'))).toEqual({
      tone: 'stopped',
      title: 'Request stopped',
      message: 'Request cancelled.',
    });
    expect(toErrorView(err('timeout')).message).toMatch(/No response after 35 seconds/);
  });

  it('a network block (Backstage) reads as blocked', () => {
    expect(toErrorView(err('not_allowed'))).toMatchObject({ tone: 'blocked', title: 'Not available on this network' });
  });

  it('a broken backend reads as broken', () => {
    expect(toErrorView(err('serving/unexpected'))).toMatchObject({ tone: 'broken', title: 'Something went wrong' });
  });
});
