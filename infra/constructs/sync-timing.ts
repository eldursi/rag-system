// Sync timing: every timeout, retrier and lock number of the 2 sync machines (D-133). No state and no
// Lambda reads a clock: these numbers are
// fixed timeouts and retry waits, and the bounds below prove they fit together.
// Tests: tests/sync-timing.test.ts, tests/architecture/sync-cadence.architecture.test.ts. Used by ExportSource
// (export-source-construct.ts), IngestSource (ingest-source-construct.ts) and the exporters (ADR-0022).
import { Duration } from 'aws-cdk-lib';
import { JitterType, type RetryProps } from 'aws-cdk-lib/aws-stepfunctions';

export const SYNC_TIMING = {
  /** The Lambda maximum. `addPythonExportLambda` sets it on both exporters. */
  exporterLambdaTimeout: Duration.minutes(15),
  /** Above the Lambda timeout, so a Task timeout never leaves an exporter call running. */
  exportBatchTaskTimeout: Duration.seconds(960),
  /** `plan`, the native lock writes, `commit`: each reads or writes 1 or 2 items. */
  shortTaskTimeout: Duration.seconds(30),
  /** Backstops only: no healthy run reaches them (section 6.1). */
  exportTimeout: Duration.hours(24),
  /**
   * ExportSource waits this long before it releases the lock on a path where an exporter call may still
   * run (spec 9.2): a failed Map stops no Lambda invocation it started. Lambda ends every call at its
   * timeout, so after the exporter timeout plus 60 s no call of this execution can write.
   */
  drainWait: Duration.seconds(15 * 60 + 60),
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
  /** IngestSource's start, get and list ingestion job timeout (D-136). */
  getJobTimeout: Duration.seconds(30),
} as const;

/**
 * The lock expiry (section 6.2, ADR-0022). A hold lasts from the export's `AddLock` to IngestSource's
 * commit or release. IngestSource renews it at `TakeOver`, so it must cover 1 machine
 * timeout plus the queue handoff before the renewal, and after a machine timeout 1 exporter call
 * can run 900 s more. So an expired lock proves its holder has stopped.
 */
export const SOURCE_LOCK = Duration.seconds(
  Math.max(SYNC_TIMING.exportTimeout.toSeconds(), SYNC_TIMING.ingestTimeout.toSeconds()) +
    SYNC_TIMING.lockMargin.toSeconds() + SYNC_TIMING.queueHandoff.toSeconds(),
);

/** A steady-state run is under 1 h. The freshness alarm window derives from this (section 6.3). */
export const HEALTHY_RUN_HOURS = 4;

// When each ExportSource schedule runs, UTC (D-39, design 69 D9). 2 runs a day: 1 missed run never ages the index past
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
/**
 * ExportSource's native lock writes (`AddLock`, `ReleaseLock...`): DynamoDB refused or failed the call.
 * A retried acquire by the same execution succeeds (`lockOwner = :me`), and a retried release deletes
 * only this execution's lock, so a retry after an unknown result is safe. `ConditionalCheckFailed` is
 * not in the list: it is an answer. The Step Functions error names are `DynamoDB.<exception>` [VERIFY]
 * against a dev run. Not in RETRIERS.
 */
export const DYNAMO_LOCK_RETRY: RetryProps = {
  errors: [
    'DynamoDB.ProvisionedThroughputExceededException', 'DynamoDB.RequestLimitExceeded', 'DynamoDB.ThrottlingException',
    'DynamoDB.InternalServerErrorException', 'DynamoDB.AmazonDynamoDBException', 'States.Timeout',
  ],
  maxAttempts: 4, interval: Duration.seconds(2), backoffRate: 2, jitterStrategy: JitterType.FULL,
};
/** ExportSource's `SendIngestionRequest` (ADR-0022): the same body on every attempt; the consumer's fixed run name makes a duplicate harmless. Not in RETRIERS. */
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

/** The configured sources. Each has 1 exporter, 1 cleanup Lambda and 1 ExportSource route. */
export const SYNC_SOURCES = ['gitlab', 'confluence'] as const;
export type SyncSource = (typeof SYNC_SOURCES)[number];

// IngestSource execution history. [VERIFY] each count with GetExecutionHistory in dev.
const EVENTS_PER_POLL = 9;
const INGEST_ALL_FIXED_EVENTS = 200;

/**
 * The most history events of 1 IngestSource execution: 60 s polls for the whole 24 h timeout. AWS caps a
 * history at 25,000 events. ExportSource's bound is per source: `checkExportBounds`.
 */
export function ingestHistoryBound(): number {
  const polls = SYNC_TIMING.ingestTimeout.toSeconds() / SYNC_TIMING.pollInterval.toSeconds();
  return polls * EVENTS_PER_POLL + INGEST_ALL_FIXED_EVENTS;
}

/** Per-source export settings (spec 3.4): context `sourceExport.<source>` overrides these dev defaults.
 * The rates are provisional and unmeasured (spec 6). */
export interface SourceExportSettings {
  readonly requestsPerMinute: number;
  /** Inline Map MaxConcurrency and the exporter's reserved concurrency; at most 40 (inline Map limit). */
  readonly concurrency: number;
  readonly maxRoundsPerScope: number;
  readonly maxWaitSeconds: number;
  readonly maxCleanupRounds: number;
}

export const SOURCE_EXPORT_DEFAULTS: Readonly<Record<SyncSource, SourceExportSettings>> = {
  gitlab: { requestsPerMinute: 200, concurrency: 1, maxRoundsPerScope: 8, maxWaitSeconds: 3600, maxCleanupRounds: 8 },
  confluence: { requestsPerMinute: 300, concurrency: 1, maxRoundsPerScope: 8, maxWaitSeconds: 3600, maxCleanupRounds: 8 },
};

export const MAX_INLINE_MAP_CONCURRENCY = 40;

/** The settings of 1 source: the defaults merged with context `sourceExport` (an object per source). */
export function sourceExportSettings(raw: unknown, source: SyncSource): SourceExportSettings {
  // The CDK CLI passes a context value as text (deployment-config emits JSON).
  const parsed = typeof raw === 'string' ? JSON.parse(raw) as unknown : raw;
  const given = (parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>)[source] : undefined) ?? {};
  if (typeof given !== 'object' || given === null) throw new Error(`context sourceExport.${source} must be an object`);
  const merged = { ...SOURCE_EXPORT_DEFAULTS[source], ...(given as Record<string, unknown>) } as Record<string, unknown>;
  for (const [key, value] of Object.entries(merged)) {
    if (!(key in SOURCE_EXPORT_DEFAULTS[source])) throw new Error(`context sourceExport.${source}.${key} is not a setting`);
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
      throw new Error(`context sourceExport.${source}.${key} must be a positive integer`);
    }
  }
  const settings = merged as unknown as SourceExportSettings;
  if (settings.concurrency > MAX_INLINE_MAP_CONCURRENCY) {
    throw new Error(`context sourceExport.${source}.concurrency ${settings.concurrency} is over the inline Map limit ${MAX_INLINE_MAP_CONCURRENCY}`);
  }
  return settings;
}

/** Step Functions history events of 1 worker round in 1 child execution, worst case with its retries.
 * [VERIFY] from a recorded mock history (spec 9.7); until then a deliberate over-estimate. */
export const HISTORY_EVENTS_PER_ROUND = 30;
/** The other events of 1 child execution (start, deadline check, result) and of the parent (lock, Map Run, completion). */
export const HISTORY_FIXED_EVENTS = 200;
export const HISTORY_EVENT_LIMIT = 20_000;
/** The parent's state data holds the scope list and 1 result per scope; Step Functions caps it at 256 KiB. */
export const STATE_DATA_LIMIT_BYTES = 200_000;
/** The bytes 1 scope result adds to the parent's state data: `{scope, outcome, heldBack, stale}` without the name. */
const RESULT_BYTES_PER_SCOPE = 90; // includes two 16-digit safe integer counts
const FIXED_STATE_BYTES = 4_096; // configuration, ARNs, deadline, cleanup and summary
/** The export deadline must leave at least this long for the scopes themselves. */
const MIN_EXPORT_SECONDS = 3_600;

/**
 * Seconds after the execution start past which a child execution calls no worker and ends `incomplete` (spec 9.7):
 * the 24 h timeout minus what may still run after it (1 worker call, 1 source wait, the cleanup rounds, the drain)
 * and a 10 min margin. So the parent always ends before its timeout and releases or hands over the lock (D-258).
 */
export function exportDeadlineSeconds(s: SourceExportSettings): number {
  const task = SYNC_TIMING.exportBatchTaskTimeout.toSeconds();
  return SYNC_TIMING.exportTimeout.toSeconds() - task - s.maxWaitSeconds - s.maxCleanupRounds * task -
    SYNC_TIMING.drainWait.toSeconds() - 600;
}

/**
 * Spec 5 and 9.7 for 1 source. Each scope is its own Standard child execution of the Distributed Map, so the
 * history bound is per child (rounds, not scopes); the parent's history does not grow with the scope count.
 * The scope list and the results must fit the parent's state data, and the deadline must leave real time.
 */
export function checkExportBounds(source: SyncSource, scopes: readonly string[], s: SourceExportSettings): void {
  const child = HISTORY_FIXED_EVENTS + s.maxRoundsPerScope * HISTORY_EVENTS_PER_ROUND;
  if (child > HISTORY_EVENT_LIMIT) {
    throw new Error(`${source}: worst-case child execution history ${child} events is over ${HISTORY_EVENT_LIMIT} (${s.maxRoundsPerScope} rounds)`);
  }
  const parent = HISTORY_FIXED_EVENTS + s.maxCleanupRounds * HISTORY_EVENTS_PER_ROUND;
  if (parent > HISTORY_EVENT_LIMIT) {
    throw new Error(`${source}: worst-case execution history ${parent} events is over ${HISTORY_EVENT_LIMIT} (${s.maxCleanupRounds} cleanup rounds)`);
  }
  const bytes = FIXED_STATE_BYTES + 2 * Buffer.byteLength(JSON.stringify(scopes)) + scopes.length * RESULT_BYTES_PER_SCOPE;
  if (bytes > STATE_DATA_LIMIT_BYTES) {
    throw new Error(`${source}: ${scopes.length} scopes need about ${bytes} bytes of state data, over ${STATE_DATA_LIMIT_BYTES}; read the list from S3 (ItemReader, new ticket)`);
  }
  if (exportDeadlineSeconds(s) < MIN_EXPORT_SECONDS) {
    throw new Error(`${source}: the export deadline leaves ${exportDeadlineSeconds(s)} s for the scopes, under ${MIN_EXPORT_SECONDS} s; lower maxWaitSeconds or maxCleanupRounds`);
  }
}
