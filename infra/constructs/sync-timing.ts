// Sync timing: every timeout, retrier and lock number of the Shape C sync machines (design 69 v5.3,
// sections 6.1 to 6.4, slice 69a). No state and no Lambda reads a clock (D5): these numbers are
// fixed timeouts and retry waits, and the bounds below prove they fit together.
// Tests: tests/sync-timing.test.ts, tests/fitness/sync-cadence.fitness.test.ts. Used by ExportAll
// (export-all-construct.ts), IngestAll (ingest-all-construct.ts) and the exporters (slice 69e).
import { Duration } from 'aws-cdk-lib';
import { JitterType, type RetryProps } from 'aws-cdk-lib/aws-stepfunctions';
import syncProtocol from '../../contracts/sync-protocol.contract.json' with { type: 'json' };

export const SYNC_TIMING = {
  /** The Lambda maximum. `addPythonExportLambda` sets it on both exporters. */
  exporterLambdaTimeout: Duration.minutes(15),
  /** Above the Lambda timeout, so a Task timeout never leaves an exporter call running. */
  exportBatchTaskTimeout: Duration.seconds(960),
  /** `acquire`, `summarise`, `release`, `commit`: each reads or writes 1 or 2 items. */
  shortTaskTimeout: Duration.seconds(30),
  /** Backstops only: no healthy run reaches them (section 6.1). */
  exportAllTimeout: Duration.hours(24),
  ingestAllTimeout: Duration.hours(24),
  /** At least 1 exporter call (15 min) plus a margin: a call can outlive its machine's timeout. */
  lockMargin: Duration.minutes(30),
  pollInterval: Duration.seconds(60),
  /** IngestAll's `StartIngestionJob` and `GetIngestionJob` Tasks (section 4.3; 30 s for both since D-136). */
  startJobTimeout: Duration.seconds(30),
  getJobTimeout: Duration.seconds(30),
} as const;

/**
 * The lock expiry (section 6.2). A hold starts and ends inside 1 execution, and after a machine
 * timeout 1 exporter call can run 900 s more, so an expired lock proves its holder has stopped.
 */
export const SOURCE_LOCK = Duration.seconds(
  Math.max(SYNC_TIMING.exportAllTimeout.toSeconds(), SYNC_TIMING.ingestAllTimeout.toSeconds()) +
    SYNC_TIMING.lockMargin.toSeconds(),
);

/** A steady-state run is under 1 h. The freshness alarm window derives from this (section 6.3). */
export const HEALTHY_RUN_HOURS = 4;

// When ExportAll runs, UTC (D-39, design 69 D9). 2 runs a day: 1 missed run never ages the index past
// 24 h. A run that finds a source's lock held skips that source (D17), so the gap no longer has to
// exceed a machine timeout. 12:00, not 15:00, since D-137: 1 run in the working day, at lunchtime.
export const SYNC_SCHEDULE_HOURS_UTC = [3, 12] as const;
/** The EventBridge Scheduler expression of `SYNC_SCHEDULE_HOURS_UTC`. */
export const SYNC_SCHEDULE_EXPRESSION = `cron(0 ${SYNC_SCHEDULE_HOURS_UTC.join(',')} * * ? *)`;

function longestScheduleGapHours(hours: readonly number[]): number {
  const sorted = [...hours].sort((a, b) => a - b);
  return Math.max(...sorted.map((h, i) => (i === sorted.length - 1 ? sorted[0]! + 24 - h : sorted[i + 1]! - h)));
}

/**
 * The longest silence a healthy system can produce: the longest schedule gap plus 1 healthy run
 * (section 6.3). With [3, 12] the gaps are 9 h and 15 h, so 15 + 4 = 19 h (D-137).
 */
export const MAX_HEALTHY_WATERMARK_SILENCE_HOURS = longestScheduleGapHours(SYNC_SCHEDULE_HOURS_UTC) + HEALTHY_RUN_HOURS;
// 2-hour periods: CloudWatch caps an alarm's evaluation range at 1 day when the period is under 1 h,
// and at 7 days otherwise (PutMetricAlarm, `Period`).
export const FRESHNESS_ALARM_PERIOD = Duration.hours(2);
const FRESHNESS_ALARM_MARGIN_HOURS = 2;
export const FRESHNESS_ALARM_EVALUATION_PERIODS = Math.ceil(
  (MAX_HEALTHY_WATERMARK_SILENCE_HOURS + FRESHNESS_ALARM_MARGIN_HOURS) / FRESHNESS_ALARM_PERIOD.toHours(),
);
/** When ops is paged about a source with no new watermark: 22 h, inside the 48 h stale warning. */
export const FRESHNESS_ALARM_WINDOW_HOURS = FRESHNESS_ALARM_EVALUATION_PERIODS * FRESHNESS_ALARM_PERIOD.toHours();

/** The exporter `Duration` alarm (D23): 80 % of the Lambda timeout, the only early warning (D5). */
export const EXPORTER_DURATION_ALARM = Duration.millis(SYNC_TIMING.exporterLambdaTimeout.toMilliseconds() * 0.8);

// The 6 retriers (section 6.1). `maxAttempts` counts retries, as in ASL.
/** A refused call never ran. No jitter: the total wait must stay above 1 exporter call (section 3.4). */
export const EXPORTER_BUSY_RETRY: RetryProps = {
  errors: ['Lambda.TooManyRequestsException'],
  maxAttempts: 6, interval: Duration.seconds(30), backoffRate: 2, maxDelay: Duration.seconds(300),
  jitterStrategy: JitterType.NONE,
};
export const LAMBDA_SERVICE_RETRY: RetryProps = {
  errors: ['Lambda.ServiceException', 'Lambda.AWSLambdaException', 'Lambda.SdkClientException'],
  maxAttempts: 3, interval: Duration.seconds(2), backoffRate: 2, jitterStrategy: JitterType.FULL,
};
export const SNS_RETRY: RetryProps = {
  errors: ['States.TaskFailed'],
  maxAttempts: 3, interval: Duration.seconds(2), backoffRate: 2, jitterStrategy: JitterType.FULL,
};
export const START_JOB_THROTTLE_RETRY: RetryProps = {
  errors: ['BedrockAgent.ThrottlingException'],
  maxAttempts: 3, interval: Duration.seconds(10), backoffRate: 2, jitterStrategy: JitterType.NONE,
};
export const KB_BUSY_RETRY: RetryProps = {
  errors: ['BedrockAgent.ConflictException', 'BedrockAgent.ServiceQuotaExceededException'],
  maxAttempts: 6, interval: Duration.seconds(30), backoffRate: 2, maxDelay: Duration.seconds(300),
  jitterStrategy: JitterType.FULL,
};
export const METRIC_RETRY: RetryProps = {
  errors: ['States.ALL'],
  maxAttempts: 3, interval: Duration.seconds(5), backoffRate: 2, jitterStrategy: JitterType.FULL,
};
/**
 * IngestAll's `GetIngestionJob` only (D-136): it only reads, so a retry is safe. 4 retries, at most
 * 5 + 10 + 20 + 40 = 75 s of wait. Past it the error still goes to `NotifyHold` (D-134). The Bedrock API
 * reference lists `InternalServerException` for GetIngestionJob; `ServiceUnavailable` only as a common
 * error, so the Step Functions name `BedrockAgent.ServiceUnavailableException` is [VERIFY].
 * Not in RETRIERS (the 6 of section 6.1).
 */
export const GET_JOB_RETRY: RetryProps = {
  errors: ['States.Timeout', 'BedrockAgent.InternalServerException', 'BedrockAgent.ServiceUnavailableException'],
  maxAttempts: 4, interval: Duration.seconds(5), backoffRate: 2, maxDelay: Duration.seconds(60),
  jitterStrategy: JitterType.FULL,
};
/** IngestAll's `commit` only (section 4.3): idempotent (D-70), so 2 retries are safe. Not in RETRIERS (the 6 of section 6.1). */
export const COMMIT_RETRY: RetryProps = {
  errors: ['States.TaskFailed'],
  maxAttempts: 2, interval: Duration.seconds(2), backoffRate: 2, jitterStrategy: JitterType.FULL,
};
export const RETRIERS = [
  EXPORTER_BUSY_RETRY, LAMBDA_SERVICE_RETRY, SNS_RETRY, START_JOB_THROTTLE_RETRY, KB_BUSY_RETRY, METRIC_RETRY,
] as const;

/** The longest total wait of a retrier: every retry at its full, capped backoff (no jitter). */
export function retryWaitSeconds(r: RetryProps): number {
  let total = 0;
  for (let i = 0; i < (r.maxAttempts ?? 3); i++) {
    const wait = (r.interval ?? Duration.seconds(1)).toSeconds() * (r.backoffRate ?? 2) ** i;
    total += Math.min(wait, r.maxDelay?.toSeconds() ?? Infinity);
  }
  return total;
}

// The batch plan numbers (section 7.2): the pacer rates, the scope weights and the batch budget
// (half the Lambda timeout). 1 home for TypeScript and Python: contracts/sync-protocol.contract.json,
// which the exporter package also ships (python-export-lambda.ts) and ingestion/common/protocol.py
// reads (D-131). Assumed numbers: the owner has no corpus numbers.
export const SYNC_PLAN = syncProtocol.plan;
export type SyncSource = keyof typeof SYNC_PLAN.sources;

/** The first-import batch size: the batch budget of calls at the pacer rate, over a new scope's weight. */
function scopesPerNewBatch(source: SyncSource): number {
  const { callsPerMinute, newScopeCalls } = SYNC_PLAN.sources[source];
  return Math.floor((SYNC_PLAN.batchBudgetSeconds / 60) * callsPerMinute / newScopeCalls);
}

/** The worst case of 1 short exporter Task: every attempt times out, every retry waits in full. */
function shortTaskBoundSeconds(): number {
  const attempts = 1 + (LAMBDA_SERVICE_RETRY.maxAttempts ?? 3) + (EXPORTER_BUSY_RETRY.maxAttempts ?? 3);
  return attempts * SYNC_TIMING.shortTaskTimeout.toSeconds() +
    retryWaitSeconds(LAMBDA_SERVICE_RETRY) + retryWaitSeconds(EXPORTER_BUSY_RETRY);
}
const SHORT_TASKS_PER_BRANCH = 3; // AddLock, Summarise, RemoveLock

/**
 * The longest successful ExportAll run for these allowlist sizes (section 6.1.1): the first import,
 * every batch just under the Lambda timeout, every short Task at its worst. The sources run in
 * parallel, so the slowest source decides.
 */
export function exportBoundSeconds(scopes: Readonly<Record<SyncSource, number>>): number {
  return Math.max(...(Object.keys(SYNC_PLAN.sources) as SyncSource[]).map((source) =>
    Math.ceil(scopes[source] / scopesPerNewBatch(source)) * SYNC_TIMING.exporterLambdaTimeout.toSeconds() +
      SHORT_TASKS_PER_BRANCH * shortTaskBoundSeconds()));
}

// Execution history events (section 6.4). [VERIFY] the per-batch and per-poll counts with
// GetExecutionHistory in dev (slice 69e).
const EVENTS_PER_BATCH = 7;
const EVENTS_PER_POLL = 9;
const EXPORT_ALL_FIXED_EVENTS = 150;
const INGEST_ALL_FIXED_EVENTS = 200;

/**
 * The most history events per execution. ExportAll: the worst plan, 1 batch per scope.
 * IngestAll: 60 s polls for the whole 24 h timeout. AWS caps a history at 25,000 events.
 * `GET_JOB_RETRY` (D-136) does not raise the bound: a retried poll adds events more slowly than
 * a 60 s poll, because each failed attempt takes up to 30 s plus its retry wait.
 */
export function historyBound(scopes: number): { exportAll: number; ingestAll: number } {
  const polls = SYNC_TIMING.ingestAllTimeout.toSeconds() / SYNC_TIMING.pollInterval.toSeconds();
  return {
    exportAll: scopes * EVENTS_PER_BATCH + EXPORT_ALL_FIXED_EVENTS,
    ingestAll: polls * EVENTS_PER_POLL + INGEST_ALL_FIXED_EVENTS,
  };
}
