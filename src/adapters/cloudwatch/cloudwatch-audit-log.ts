// CloudWatchAuditLog: the production AuditLogPort adapter. Writes each /query audit event to a
// dedicated CloudWatch Logs group/stream — the immutable audit trail that substitutes for
// per-user audit in the no-SSO MVP (ADR-0009).
//
// GATE NOTE: built ahead of the gate on user instruction; verified shipped SDK
// (@aws-sdk/client-cloudwatch-logs 3.1073.0), mock-tested, zero live calls (ADR-0013). The log
// group/stream + IAM are provisioned by the CDK stack (ticket #6); live integration pending.
//
// Modern CloudWatch Logs PutLogEvents no longer requires a sequenceToken, so there is no token
// bookkeeping. The only lifecycle concern is a missing stream: we lazily CreateLogStream on the
// first ResourceNotFoundException and retry once. Invariants: #1 (eu-west-1 client), #2 (AWS types
// here), #4 (no throwing across the boundary — failures become a typed AuditLogError).
import { PutLogEventsCommand, CreateLogStreamCommand } from '@aws-sdk/client-cloudwatch-logs';
import { ok, err, type Result } from '../../core/result/result.js';
import type { AuditLogError } from '../../core/errors/errors.js';
import type { AuditLogPort, QueryAuditEvent } from '../../modules/ports/audit-log-port.js';

export interface LogsClient {
  send(command: unknown): Promise<unknown>;
}

export interface CloudWatchAuditLogConfig {
  readonly logGroupName: string;
  // One stream per writer instance avoids cross-instance contention; the compose root supplies a
  // unique name (e.g. including the Lambda log-stream / instance id).
  readonly logStreamName: string;
}

export class CloudWatchAuditLog implements AuditLogPort {
  constructor(
    private readonly client: LogsClient,
    private readonly config: CloudWatchAuditLogConfig,
  ) {}

  async recordQuery(event: QueryAuditEvent): Promise<Result<void, AuditLogError>> {
    // The audit event is the log message; the audit timestamp drives the log event time.
    const logEvents = [{ timestamp: this.eventMillis(event), message: JSON.stringify(event) }];
    const put = async (): Promise<{ rejectedLogEventsInfo?: unknown }> =>
      (await this.client.send(
        new PutLogEventsCommand({
          logGroupName: this.config.logGroupName,
          logStreamName: this.config.logStreamName,
          logEvents,
        }),
      )) as { rejectedLogEventsInfo?: unknown };
    try {
      return this.checkRejected(await put());
    } catch (e) {
      // The stream may not exist yet — create it once, then retry the put.
      if ((e as { name?: string } | null)?.name === 'ResourceNotFoundException') {
        try {
          await this.client.send(
            new CreateLogStreamCommand({
              logGroupName: this.config.logGroupName,
              logStreamName: this.config.logStreamName,
            }),
          );
        } catch (createError) {
          // A concurrent writer may have created it first — that's success, proceed to the retry
          // put. Any other create failure is fatal (Codex M3).
          if ((createError as { name?: string } | null)?.name !== 'ResourceAlreadyExistsException') {
            return err({ kind: 'audit/backend-unavailable', message: this.message(createError) });
          }
        }
        try {
          return this.checkRejected(await put());
        } catch (retryError) {
          return err({ kind: 'audit/backend-unavailable', message: this.message(retryError) });
        }
      }
      return err({ kind: 'audit/backend-unavailable', message: this.message(e) });
    }
  }

  // PutLogEvents can SUCCEED at the request level while rejecting the event (bad/old/new timestamp,
  // expired retention). We send exactly one event, so any rejection means the audit was NOT
  // recorded → fail closed rather than return ok (ADR-0009; Codex M4).
  private checkRejected(resp: { rejectedLogEventsInfo?: unknown }): Result<void, AuditLogError> {
    const info = resp.rejectedLogEventsInfo as
      | { tooNewLogEventStartIndex?: number; tooOldLogEventEndIndex?: number; expiredLogEventEndIndex?: number }
      | undefined;
    // Fail closed only if an actual rejection index is present — an empty object is a no-op.
    const rejected =
      info != null &&
      [info.tooNewLogEventStartIndex, info.tooOldLogEventEndIndex, info.expiredLogEventEndIndex].some(
        (i) => typeof i === 'number',
      );
    if (rejected) {
      return err({ kind: 'audit/backend-unavailable', message: `audit event rejected: ${JSON.stringify(info)}` });
    }
    return ok(undefined);
  }

  // CloudWatch wants epoch millis; fall back to now if the ISO timestamp is unparseable.
  private eventMillis(event: QueryAuditEvent): number {
    const parsed = Date.parse(event.timestamp);
    return Number.isNaN(parsed) ? Date.now() : parsed;
  }

  private message(e: unknown): string {
    return (e as { message?: string } | null)?.message ?? String(e);
  }
}
