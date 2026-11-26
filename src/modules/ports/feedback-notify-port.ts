// The 2 ports of the feedback notifier (ticket 71): a daily counter and the ops topic. AWS-free.
// The notifier is its own Lambda on the FeedbackTable stream; the query Lambda never calls these.
import type { Result } from '../../core/result/result.js';
import type { FeedbackNotifyError } from '../../core/errors/errors.js';

// What 1 counter step returned: the day's new count, or `capped` when the count was already past
// the limit (the conditional write refused it).
export type CapStep = { readonly count: number } | { readonly capped: true };

export interface NotifyCapPort {
  // Adds 1 to the counter of `day` (UTC, YYYY-MM-DD) while the count is at most `dailyMax`.
  // So the count can reach dailyMax + 1 once: that step is the first refusal of the day.
  take(day: string, dailyMax: number): Promise<Result<CapStep, FeedbackNotifyError>>;
}

// 1 plain-text message. The subject never holds text a user wrote.
export interface OpsMessage {
  readonly subject: string;
  readonly body: string;
}

export interface OpsNotifierPort {
  // Publishes 1 message to the ops topic with the attribute `source = feedback`.
  publish(message: OpsMessage): Promise<Result<void, FeedbackNotifyError>>;
}
