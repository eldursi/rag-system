// Test doubles for the feedback notifier ports (ticket 71, ADR-0012). FakeNotifyCap keeps 1 counter
// per day with the same rule as the DynamoDB item: add 1 while the count is at most dailyMax.
import { ok, err, type Result } from '../../core/result/result.js';
import type { FeedbackNotifyError } from '../../core/errors/errors.js';
import type { CapStep, NotifyCapPort, OpsMessage, OpsNotifierPort } from '../../modules/ports/feedback-notify-port.js';

export class FakeNotifyCap implements NotifyCapPort {
  readonly counts = new Map<string, number>();
  constructor(private readonly fail = false) {}

  async take(day: string, dailyMax: number): Promise<Result<CapStep, FeedbackNotifyError>> {
    if (this.fail) return err({ kind: 'notify/backend-unavailable', message: 'fake counter outage' });
    const count = this.counts.get(day) ?? 0;
    if (count > dailyMax) return ok({ capped: true });
    this.counts.set(day, count + 1);
    return ok({ count: count + 1 });
  }
}

export class FakeOpsNotifier implements OpsNotifierPort {
  readonly published: OpsMessage[] = [];
  constructor(private readonly fail = false) {}

  async publish(message: OpsMessage): Promise<Result<void, FeedbackNotifyError>> {
    if (this.fail) return err({ kind: 'notify/backend-unavailable', message: 'fake topic outage' });
    this.published.push(message);
    return ok(undefined);
  }
}
