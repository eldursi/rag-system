// Sync timing: every timeout, retrier and lock number of the 2 sync machines (D-133). No state and no
// Lambda reads a clock: these numbers are
// fixed timeouts and retry waits, and the bounds below prove they fit together.
// Tests: tests/sync-timing.test.ts, tests/architecture/sync-cadence.architecture.test.ts. Used by ExportAll
// (export-all-construct.ts), IngestSource (ingest-source-construct.ts) and the exporters (ADR-0022).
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
  ingestTimeout: Duration.hours(24),
  /** At least 1 exporter call (15 min) plus a margin: a call can outlive its machine's timeout. */
  lockMargin: Duration.minutes(30),
  pollInterval: Duration.seconds(60),
  /** IngestSource waits this long when a job runs on any data source of the KB (AWS sample: 300 s). */
  capacityWait: Duration.seconds(300),
  /**
   * The longest time from an ingestion request to IngestSource's `TakeOver` (ADR-0022): SQS tries
   * `maxReceiveCount` times, each up to `queueVisibility`. Past it the request is in the DLQ and no
   * ingestion runs; a later takeover of an expired lock is still safe (the holder has stopped).
   */
  queueHandoff: Duration.minutes(30),
  consumerTimeout: Duration.seconds(30),
  /** 6 x the consumer timeout (AWS: Lambda with SQS). */
  queueVisibility: Duration.seconds(180),
  maxReceiveCount: 5,
  /** IngestSource's `StartIngestionJob`, `GetIngestionJob` and `ListIngestionJobs` Tasks (section 4.3; 30 s for both since D-136). */
  startJobTimeout: Duration.seconds(30),
  getJobTimeout: Duration.seconds(30),
} as const;

/**
 * The lock expiry (section 6.2, ADR-0022). A hold lasts from the export's `AddLock` to IngestSource's
 * commit or release. IngestSource renews it at `TakeOver`, so it must cover 1 machine
 * timeout plus the queue handoff before the renewal, and after a machine timeout 1 exporter call
 * can run 900 s more. So an expired lock proves its holder has stopped.
 */
export const SOURCE_LOCK = Duration.seconds(
  Math.max(SYNC_TIMING.exportAllTimeout.toSeconds(), SYNC_TIMING.ingestTimeout.toSeconds()) +
    SYNC_TIMING.lockMargin.toSeconds() + SYNC_TIMING.queueHandoff.toSeconds(),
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
export const MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS = longestScheduleGapHours(SYNC_SCHEDULE_HOURS_UTC) + HEALTHY_RUN_HOURS;
// 2-hour periods: CloudWatch caps an alarm's evaluation range at 1 day when the period is under 1 h,
// and at 7 days otherwise (PutMetricAlarm, `Period`).
export const FRESHNESS_ALARM_PERIOD = Duration.hours(2);
const FRESHNESS_ALARM_MARGIN_HOURS = 2;
export const FRESHNESS_ALARM_EVALUATION_PERIODS = Math.ceil(
  (MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS + FRESHNESS_ALARM_MARGIN_HOURS) / FRESHNESS_ALARM_PERIOD.toHours(),
);
/** When ops is paged about a source with no new last complete sync: 22 h, inside the 48 h stale warning. */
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
/**
 * IngestSource's `GetIngestionJob` and `ListIngestionJobs` (D-136): it only reads, so a retry is safe. 4 retries, at most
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
/** ExportAll's `SendIngestionRequest` (ADR-0022): the same body on every attempt; the consumer's fixed run name makes a duplicate harmless. Not in RETRIERS. */
export const COMPLETION_RETRY: RetryProps = {
  errors: ['States.ALL'],
  maxAttempts: 3, interval: Duration.seconds(5), backoffRate: 2, jitterStrategy: JitterType.FULL,
};
/**
 * IngestSource's `sync_ingest` steps (ADR-0022): each step is idempotent, so a timeout, a refused call
 * or an AWS error inside the step (`ClientError`) is retried. The named outcomes (`RequestRejected`,
 * `LockLost`, `StartRefused`, `IngestionJobFailed`, `HeartbeatFailed`) are final. Not in RETRIERS.
 */
export const INGEST_STEP_RETRY: RetryProps = {
  errors: ['States.Timeout', 'Sandbox.Timedout', 'Lambda.Unknown', 'Lambda.TooManyRequestsException', 'ClientError'],
  maxAttempts: 3, interval: Duration.seconds(5), backoffRate: 2, jitterStrategy: JitterType.FULL,
};
export const RETRIERS = [
  EXPORTER_BUSY_RETRY, LAMBDA_SERVICE_RETRY, SNS_RETRY, GET_JOB_RETRY, INGEST_STEP_RETRY, COMPLETION_RETRY,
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

// The batch plan numbers (section 7.2): the rate limits, the scope weights and the batch budget
// (half the Lambda timeout). 1 home for TypeScript and Python: contracts/sync-protocol.contract.json,
// which the exporter package also ships (python-export-lambda.ts) and ingestion/common/protocol.py
// reads (D-131). Assumed numbers: the owner has no corpus numbers.
export const SYNC_PLAN = syncProtocol.plan;
export type SyncSource = keyof typeof SYNC_PLAN.sources;

/** The first-import batch size: the batch budget of calls at the rate limit, over a new scope's weight. */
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

// Execution history events per run. [VERIFY] the per-batch and per-poll counts with
// GetExecutionHistory in dev.
const EVENTS_PER_BATCH = 7;
const EVENTS_PER_POLL = 9;
const EXPORT_ALL_FIXED_EVENTS = 150;
const INGEST_ALL_FIXED_EVENTS = 200;

/**
 * The most history events per execution. ExportAll: the worst plan, 1 batch per scope.
 * IngestSource: 60 s polls for the whole 24 h timeout. AWS caps a history at 25,000 events.
 * `GET_JOB_RETRY` (D-136) does not raise the bound: a retried poll adds events more slowly than
 * a 60 s poll, because each failed attempt takes up to 30 s plus its retry wait.
 */
export function historyBound(scopes: number): { exportAll: number; ingestAll: number } {
  const polls = SYNC_TIMING.ingestTimeout.toSeconds() / SYNC_TIMING.pollInterval.toSeconds();
  return {
    exportAll: scopes * EVENTS_PER_BATCH + EXPORT_ALL_FIXED_EVENTS,
    ingestAll: polls * EVENTS_PER_POLL + INGEST_ALL_FIXED_EVENTS,
  };
}
