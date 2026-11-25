// The one answer view-model. Every display decision (refusal wording, how a
// cap or pause reads) is made here; both render surfaces only draw the result.
import { describe, it, expect } from 'vitest';
import { toAnswerView, toErrorView } from '../src/answer-view.js';
import { GUARDRAIL_BLOCK_TEXT } from '../src/types.js';
import type { RagAnswer, RagError } from '../src/types.js';

const answer = (over: Partial<RagAnswer> = {}): RagAnswer => ({
  answer: 'Rotate the key monthly.',
  citations: [],
  refused: false,
  degraded: false,
  contextUsagePercent: 12,
  lane: 'answer',
  latencyMs: 840,
  traceId: 'trace-1',
  ...over,
});

describe('toAnswerView: answer', () => {
  it('maps an answer to body, citations and trace id', () => {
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
    // A card carries only its number, label and link: no snippet, no freshness (D-119).
    // An s3:// URI is shown as text, never as a link.
    expect(view.citations).toEqual([
      { index: 1, label: 'Runbook', href: 'https://docs.example.com/r' },
      { index: 2, label: 's3://corpus/x.md', href: null },
      { index: 3, label: 'Source 3', href: null },
    ]);
  });

  it('has no footer badges, whatever the lane, context use, latency or degraded flag (D-119)', () => {
    for (const over of [{}, { lane: 'unknown' as const }, { degraded: true }]) {
      const view = toAnswerView(answer(over));
      if (view.kind !== 'answer') throw new Error('expected an answer view');
      expect(view).not.toHaveProperty('badges');
    }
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

describe('toAnswerView: guardrail block (D-155)', () => {
  it('gives a blocked question its own title and keeps the body and the tone of a refusal', () => {
    const view = toAnswerView(answer({ refused: true, answer: GUARDRAIL_BLOCK_TEXT }));
    expect(view).toEqual({
      kind: 'refusal',
      title: 'Outside what I can answer',
      body: GUARDRAIL_BLOCK_TEXT,
      traceId: 'trace-1',
    });
  });

  it('keeps the old title for the normal refusal text and for other text', () => {
    for (const text of ["I couldn't find a grounded answer in the docs.", `${GUARDRAIL_BLOCK_TEXT} Extra.`]) {
      expect(toAnswerView(answer({ refused: true, answer: text }))).toMatchObject({
        title: "Couldn't find a grounded answer",
      });
    }
  });
});

describe('toAnswerView: related links', () => {
  it('maps related to label and href; a non-http URL stays text; none gives an empty list', () => {
    const view = toAnswerView(
      answer({
        related: [
          { title: ' SRE-204 ', url: 'https://wiki.example.com/a' },
          { title: 'Local', url: 's3://corpus/x.md' },
        ],
      }),
    );
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.related).toEqual([
      { label: 'SRE-204', href: 'https://wiki.example.com/a' },
      { label: 'Local', href: null },
    ]);
    const none = toAnswerView(answer());
    if (none.kind !== 'answer') throw new Error('expected an answer view');
    expect(none.related).toEqual([]);
  });
});

describe('toErrorView', () => {
  const err = (kind: RagError['kind'], message = 'backend text'): RagError => ({ error: message, kind });

  it('a spent daily cap reads as a budget limit and keeps the backend sentence', () => {
    expect(toErrorView(err('cost/over-cap', 'Limit hit.'))).toEqual({
      tone: 'budget',
      title: 'Daily limit reached',
      message: 'Limit hit.',
    });
  });

  it('the kill switch has its own title, not the daily-limit one', () => {
    expect(toErrorView(err('cost/kill-switch', 'Paused by an operator.'))).toEqual({
      tone: 'paused',
      title: 'Service paused',
      message: 'Paused by an operator.',
    });
  });

  it('a freshness pause reads as paused, not as a failure', () => {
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

  it('a busy service reads as temporary and keeps the backend sentence (D-143)', () => {
    expect(toErrorView(err('request/rate-limited', 'Ask the docs is busy. Try again in a few seconds.'))).toEqual({
      tone: 'paused',
      title: 'Ask the docs is busy',
      message: 'Ask the docs is busy. Try again in a few seconds.',
    });
  });

  it('a request refused by a proxy reads as refused access, not as a fault (D-89)', () => {
    expect(toErrorView(err('not_allowed'))).toMatchObject({ tone: 'blocked', title: 'Access refused' });
  });

  it('an unexpected backend error reads as something went wrong', () => {
    expect(toErrorView(err('serving/unexpected'))).toMatchObject({ tone: 'broken', title: 'Something went wrong' });
  });
});

// D-78: the index age and the stale / partial warnings are decided here, once, for both surfaces.
describe('index view (D-75, D-78)', () => {
  const NOW = Date.parse('2026-11-18T12:00:00Z');
  const index = (over: Partial<NonNullable<RagAnswer['index']>> = {}) => ({
    updatedAt: '2026-11-18T09:00:00Z',
    stale: false,
    partial: false,
    ...over,
  });

  it('shows the age and no warning for a fresh, complete index', () => {
    const view = toAnswerView(answer({ index: index() }), NOW);
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.index).toEqual({ age: 'Index updated 3 hours ago', warnings: [] });
  });

  it('words minutes and days, and singular units', () => {
    const age = (updatedAt: string) => {
      const v = toAnswerView(answer({ index: index({ updatedAt }) }), NOW);
      return v.kind === 'answer' ? v.index?.age : undefined;
    };
    expect(age('2026-11-18T11:59:30Z')).toBe('Index updated just now');
    expect(age('2026-11-18T11:59:00Z')).toBe('Index updated 1 minute ago');
    expect(age('2026-11-16T12:00:00Z')).toBe('Index updated 2 days ago');
  });

  it('warns when the index is stale', () => {
    const view = toAnswerView(answer({ index: index({ updatedAt: '2026-11-10T00:00:00Z', stale: true }) }), NOW);
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.index?.age).toBe('Index updated 8 days ago');
    expect(view.index?.warnings).toEqual(['The index may be out of date. This answer could miss recent changes.']);
  });

  it('warns when some sources could not be updated', () => {
    const view = toAnswerView(answer({ index: index({ partial: true }) }), NOW);
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.index?.warnings).toEqual(['Some sources could not be updated.']);
  });

  it('says so when a source has never synced', () => {
    const view = toAnswerView(answer({ index: index({ updatedAt: null, stale: true }) }), NOW);
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.index?.age).toBe('Index has not been updated yet');
    expect(view.index?.warnings).toHaveLength(1);
  });

  it('carries the index on a refusal and on an error', () => {
    const refusal = toAnswerView(answer({ refused: true, index: index() }), NOW);
    expect(refusal.index?.age).toBe('Index updated 3 hours ago');
    const err: RagError = { error: 'Answering is paused.', kind: 'freshness/paused', index: index({ stale: true }) };
    expect(toErrorView(err, NOW).index?.warnings).toHaveLength(1);
  });

  it('shows no index line when the backend sent none', () => {
    const view = toAnswerView(answer(), NOW);
    expect(view.index).toBeUndefined();
    expect(toErrorView({ error: 'x', kind: 'serving/unexpected' }, NOW).index).toBeUndefined();
  });
});
