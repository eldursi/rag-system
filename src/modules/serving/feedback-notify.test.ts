// Feedback notifier logic: skip, cap, closing line, message text. Fakes only, no AWS.
import { describe, expect, it } from 'vitest';
import { FakeNotifyCap, FakeOpsNotifier } from '../../implementations/fake/fake-feedback-notify.js';
import { DEFAULT_FEEDBACK_NOTIFY_DAILY_MAX } from '../../../contracts/runtime-constants.js';
import {
  buildNotice,
  capDecision,
  newThumbsDown,
  notifyThumbsDown,
  type FeedbackChange,
} from './feedback-notify.js';

const TABLE = 'RagRetrievalStack-FeedbackTable-X';
const down = (traceId: string, extra: Partial<FeedbackChange> = {}): FeedbackChange => ({
  traceId, verdict: 'down', timestamp: `2026-11-26T10:00:${traceId.padStart(2, '0').slice(-2)}Z`, ...extra,
});

function deps(cap = new FakeNotifyCap(), notifier = new FakeOpsNotifier(), day = '2026-11-26', dailyMax = 25) {
  return { cap, notifier, tableName: TABLE, dailyMax, now: () => new Date(`${day}T12:00:00Z`) };
}

describe('newThumbsDown', () => {
  it('(a) keeps only changes to down', () => {
    const out = newThumbsDown([
      down('1'),
      { traceId: '2', verdict: 'up', timestamp: '2026-11-26T10:00:02Z' },
      { traceId: '3', oldVerdict: 'down' }, // a removal (TTL delete): no new verdict
    ]);
    expect(out.map((r) => r.traceId)).toEqual(['1']);
  });

  it('(b) skips a repeated down (old image already down), keeps up -> down', () => {
    const out = newThumbsDown([down('1', { oldVerdict: 'down' }), down('2', { oldVerdict: 'up' })]);
    expect(out.map((r) => r.traceId)).toEqual(['2']);
  });
});

describe('buildNotice', () => {
  const sample = () => buildNotice(newThumbsDown([
    down('2', { comment: 'COMMENT-TEXT', category: 'outdated', sourceIp: '203.0.113.7' }),
    down('1', { sourceIp: '203.0.113.7' }),
  ]), TABLE);

  it('(c) has the count, the time range, the traceIds, the category beside the comment, the table', () => {
    const msg = sample();
    expect(msg.body).toContain('2 new thumbs-down reports');
    expect(msg.body).toContain('Time range (UTC): 2026-11-26T10:00:01Z to 2026-11-26T10:00:02Z');
    expect(msg.body).toContain('traceId: 1');
    expect(msg.body).toContain('traceId: 2');
    expect(msg.body).toContain(`Table: ${TABLE}`);
    expect(msg.body).toMatch(/traceId: 2\ntime: [^\n]+\ncategory: outdated\ncomment \(user text, verbatim\):\n {2}\| COMMENT-TEXT/);
    expect(msg.body).toMatch(/traceId: 1\ntime: [^\n]+\ncategory: \(none\)\ncomment: \(none\)/);
  });

  it('(c) never puts the comment in the subject, and the IP nowhere', () => {
    const msg = sample();
    expect(msg.subject).toBe('rag-system: 2 new thumbs-down reports');
    expect(msg.subject).not.toContain('COMMENT-TEXT');
    expect(JSON.stringify(msg)).not.toContain('203.0.113.7');
  });

  it('prefixes every comment line, so a comment cannot pose as the notice', () => {
    const body = buildNotice(newThumbsDown([down('1', { comment: 'line one\nTable: fake' })]), TABLE).body;
    expect(body).toContain('  | line one\n  | Table: fake');
  });

  it('lists at most 5 reports and says how many are not listed', () => {
    const many = newThumbsDown(Array.from({ length: 7 }, (_, i) => down(String(i + 1), { comment: `C${i + 1}` })));
    const body = buildNotice(many, TABLE).body;
    expect(body.match(/^traceId: /gm)).toHaveLength(5);
    expect(body).toContain('2 more reports not listed');
    expect(body).not.toContain('C6');
  });
});

describe('capDecision', () => {
  it('sends up to the max, closes once at max + 1, then stays silent', () => {
    expect(capDecision({ count: 25 }, 25)).toBe('send');
    expect(capDecision({ count: 26 }, 25)).toBe('final');
    expect(capDecision({ capped: true }, 25)).toBe('silent');
  });
});

describe('notifyThumbsDown', () => {
  it('the default cap is 25 (owner decision 2026-11-26)', () => {
    expect(DEFAULT_FEEDBACK_NOTIFY_DAILY_MAX).toBe(25);
  });

  it('(d) a batch of 100 gives 1 message', async () => {
    const d = deps();
    const r = await notifyThumbsDown(Array.from({ length: 100 }, (_, i) => down(String(i))), d);
    expect(r).toEqual({ ok: true, value: { kind: 'sent', reports: 100 } });
    expect(d.notifier.published).toHaveLength(1);
    expect(d.notifier.published[0]!.body).toContain('100 new thumbs-down reports');
  });

  it('a batch with nothing new writes no counter and sends nothing', async () => {
    const d = deps();
    const r = await notifyThumbsDown([down('1', { oldVerdict: 'down' })], d);
    expect(r).toEqual({ ok: true, value: { kind: 'nothing-new' } });
    expect(d.cap.counts.size).toBe(0);
    expect(d.notifier.published).toHaveLength(0);
  });

  it('cap: the 25th email sends, the 26th becomes 1 closing line, then silence; the next day starts again', async () => {
    const cap = new FakeNotifyCap();
    const notifier = new FakeOpsNotifier();
    const kinds: string[] = [];
    for (let i = 0; i < 28; i += 1) {
      const r = await notifyThumbsDown([down(String(i))], deps(cap, notifier));
      kinds.push(r.ok ? r.value.kind : 'error');
    }
    expect(kinds.slice(0, 25).every((k) => k === 'sent')).toBe(true);
    expect(kinds.slice(25)).toEqual(['limit-notice', 'silent', 'silent']);
    expect(notifier.published).toHaveLength(26);
    expect(notifier.published[25]!.subject).toBe('rag-system: daily feedback email limit reached');
    expect(notifier.published[25]!.body).toContain('Daily notification limit reached (25 emails, UTC day)');
    expect(notifier.published[25]!.body).toContain('1 more thumbs-down report is in the table');

    const next = await notifyThumbsDown([down('99')], deps(cap, notifier, '2026-11-27'));
    expect(next).toEqual({ ok: true, value: { kind: 'sent', reports: 1 } });
  });

  it('a daily max of 0 turns emails off without a counter write', async () => {
    const d = deps(undefined, undefined, undefined, 0);
    expect(await notifyThumbsDown([down('1')], d)).toEqual({ ok: true, value: { kind: 'silent', reports: 1 } });
    expect(d.cap.counts.size).toBe(0);
  });

  it('a counter or topic failure is a typed error, not a throw', async () => {
    expect(await notifyThumbsDown([down('1')], deps(new FakeNotifyCap(true))))
      .toEqual({ ok: false, error: { kind: 'notify/backend-unavailable', message: 'fake counter outage' } });
    expect(await notifyThumbsDown([down('1')], deps(undefined, new FakeOpsNotifier(true))))
      .toEqual({ ok: false, error: { kind: 'notify/backend-unavailable', message: 'fake topic outage' } });
  });
});
