// Feedback notifier (ticket 71, design B): the pure logic between a batch of FeedbackTable stream
// changes and at most 1 email to the ops topic. AWS-free (AGENTS.md rule 3); the stream parsing,
// the counter and the SNS call are adapters, wired in `adapters/notify/feedback-notify-entry.ts`.
//
// Anti-spam layers: (1) the event source mapping passes only `verdict = down`; (2) its 300 s window
// turns a burst into 1 batch; (3) `newThumbsDown` skips a change whose old image was already `down`;
// (4) the daily cap: 1 conditional counter write per email, and 1 closing line on the first refusal.
import { ok, type Result } from '../../core/result/result.js';
import type { FeedbackNotifyError } from '../../core/errors/errors.js';
import type { CapStep, NotifyCapPort, OpsMessage, OpsNotifierPort } from '../ports/feedback-notify-port.js';

// Owner decision 2026-11-26: at most 25 emails per UTC day (env `FEEDBACK_NOTIFY_DAILY_MAX`).
export const DEFAULT_FEEDBACK_NOTIFY_DAILY_MAX = 25;
// The email lists at most this many reports; the count covers all of them.
export const MAX_LISTED_REPORTS = 5;
export const RUNBOOK_SECTION = 'docs/RUNBOOK.md, "Feedback emails"';

// 1 stream change, already read from the DynamoDB images by the adapter. `sourceIp` is read too, so
// the tests can prove it never reaches the message.
export interface FeedbackChange {
  readonly traceId: string;
  readonly verdict?: string; // new image
  readonly oldVerdict?: string; // old image; undefined on INSERT
  readonly timestamp?: string;
  readonly category?: string;
  readonly comment?: string;
  readonly sourceIp?: string;
}

export interface ThumbsDown {
  readonly traceId: string;
  readonly timestamp: string;
  readonly category?: string;
  readonly comment?: string;
}

export type CapDecision = 'send' | 'final' | 'silent';

export type NotifyOutcome =
  | { readonly kind: 'nothing-new' }
  | { readonly kind: 'sent'; readonly reports: number }
  | { readonly kind: 'limit-notice'; readonly reports: number }
  | { readonly kind: 'silent'; readonly reports: number };

export interface NotifyDeps {
  readonly cap: NotifyCapPort;
  readonly notifier: OpsNotifierPort;
  readonly tableName: string;
  readonly dailyMax: number;
  readonly now?: () => Date;
}

// Only a change to `down` is new. A repeated post of the same answer (old image already `down`)
// is not, and neither is a removal (no new verdict).
export function newThumbsDown(changes: readonly FeedbackChange[]): ThumbsDown[] {
  return changes
    .filter((c) => c.verdict === 'down' && c.oldVerdict !== 'down')
    .map((c) => ({
      traceId: c.traceId,
      timestamp: c.timestamp ?? '',
      ...(c.category ? { category: c.category } : {}),
      ...(c.comment ? { comment: c.comment } : {}),
    }))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

// The counter step allows counts 1..dailyMax; count dailyMax + 1 is the first refusal of the day;
// a refused write (`capped`) means the closing line already went out.
export function capDecision(step: CapStep, dailyMax: number): CapDecision {
  if ('capped' in step) return 'silent';
  if (step.count <= dailyMax) return 'send';
  return step.count === dailyMax + 1 ? 'final' : 'silent';
}

const plural = (n: number): string => (n === 1 ? '' : 's');

// The digest. Subject: a count only. Body: count, time range, table, runbook section, then up to 5
// reports. Each comment sits after a fixed label, every line prefixed with "  | ", so a comment
// cannot pose as part of the notice. Never the source IP, the question or the answer.
export function buildNotice(reports: readonly ThumbsDown[], tableName: string): OpsMessage {
  const n = reports.length;
  const listed = reports.slice(0, MAX_LISTED_REPORTS);
  const lines = [
    `${n} new thumbs-down report${plural(n)} on rag-system answers.`,
    `Time range (UTC): ${reports[0]?.timestamp ?? '?'} to ${reports[n - 1]?.timestamp ?? '?'}`,
    `Table: ${tableName}`,
    `Runbook: ${RUNBOOK_SECTION}`,
  ];
  listed.forEach((r, i) => {
    lines.push('', `Report ${i + 1} of ${n}`, `traceId: ${r.traceId}`, `time: ${r.timestamp}`);
    lines.push(`category: ${r.category ?? '(none)'}`);
    if (r.comment) {
      lines.push('comment (user text, verbatim):', ...r.comment.split(/\r?\n/).map((l) => `  | ${l}`));
    } else {
      lines.push('comment: (none)');
    }
  });
  if (n > listed.length) {
    lines.push('', `${n - listed.length} more report${plural(n - listed.length)} not listed: query ${tableName} for verdict = down.`);
  }
  return { subject: `rag-system: ${n} new thumbs-down report${plural(n)}`, body: lines.join('\n') };
}

// The closing line, sent once on the first refusal of the UTC day.
export function buildLimitNotice(reports: number, tableName: string, dailyMax: number): OpsMessage {
  return {
    subject: 'rag-system: daily feedback email limit reached',
    body: [
      `Daily notification limit reached (${dailyMax} emails, UTC day); ${reports} more thumbs-down report${plural(reports)} ${reports === 1 ? 'is' : 'are'} in the table.`,
      `Later thumbs-down reports today are stored in ${tableName} without an email. Emails start again at 00:00 UTC.`,
      `Runbook: ${RUNBOOK_SECTION}`,
    ].join('\n'),
  };
}

// 1 batch: at most 1 counter write and at most 1 publish. A failed write or publish is a typed
// error; the entry turns it into a failed invocation, so the event source mapping retries it.
export async function notifyThumbsDown(
  changes: readonly FeedbackChange[],
  deps: NotifyDeps,
): Promise<Result<NotifyOutcome, FeedbackNotifyError>> {
  const reports = newThumbsDown(changes);
  if (reports.length === 0) return ok({ kind: 'nothing-new' });
  // 0 or less turns the emails off without a counter write.
  if (deps.dailyMax <= 0) return ok({ kind: 'silent', reports: reports.length });
  const day = (deps.now ?? (() => new Date()))().toISOString().slice(0, 10);
  const step = await deps.cap.take(day, deps.dailyMax);
  if (!step.ok) return step;
  const decision = capDecision(step.value, deps.dailyMax);
  if (decision === 'silent') return ok({ kind: 'silent', reports: reports.length });
  const message = decision === 'send'
    ? buildNotice(reports, deps.tableName)
    : buildLimitNotice(reports.length, deps.tableName, deps.dailyMax);
  const published = await deps.notifier.publish(message);
  if (!published.ok) return published;
  return ok({ kind: decision === 'send' ? 'sent' : 'limit-notice', reports: reports.length });
}
