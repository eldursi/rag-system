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

describe('toAnswerView: degraded (always false since D-53)', () => {
  it('shows no degraded badge, even if a backend sends the flag', () => {
    const view = toAnswerView(answer({ degraded: true }));
    if (view.kind !== 'answer') throw new Error('expected an answer view');
    expect(view.badges.map((b) => b.label)).not.toContain('degraded');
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

  it('a spent daily cap reads as a budget limit and keeps the backend sentence', () => {
    expect(toErrorView(err('cost/over-cap', 'Limit hit.'))).toEqual({
      tone: 'budget',
      title: 'Daily limit reached',
      message: 'Limit hit.',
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
