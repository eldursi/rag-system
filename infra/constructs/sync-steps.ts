// Sync steps: the shared state builders of the 2 sync machines (D-133). ExportAll puts 1
// `exportBranch` per source in its Parallel state; IngestAll uses `exporterCall`, `releaseLock` and
// `notify`. Tests: tests/architecture/sync-machines.architecture.test.ts.
// Rules: every exporter Task has a 30 s attempt timeout, LAMBDA_SERVICE_RETRY and
// EXPORTER_BUSY_RETRY (section 3.4: with reserved concurrency 1, a refused call never ran, so the
// retry is safe); every Choice comparison sits behind IsPresent; every email holds only the source,
// the error name and the execution ARN (D26).
import {
  Choice, Condition, JsonPath, Map, Pass, TaskInput, Timeout, type IChainable,
} from 'aws-cdk-lib/aws-stepfunctions';
import { LambdaInvoke, SnsPublish } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import syncProtocol from '../../contracts/sync-protocol.contract.json' with { type: 'json' };
import { EXPORTER_BUSY_RETRY, LAMBDA_SERVICE_RETRY, SNS_RETRY, SYNC_TIMING } from './sync-timing.js';

/** The value of each `exportBatch` result field when the batch timed out (`BatchTimedOut`). */
const TIMED_OUT_VALUES: Readonly<Record<string, unknown>> = {
  index: JsonPath.numberAt('$.index'), complete: false, heldBack: 0, stale: 0,
};

/**
 * The `BatchTimedOut` Pass parameters: 1 entry per `exportBatch.out` key of the contract, in its
 * order. A contract key with no timeout value throws at synth, so a new field cannot be forgotten.
 */
export function timedOutBatchResult(outKeys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(outKeys.map((key) => {
    if (!(key in TIMED_OUT_VALUES)) throw new Error(`BatchTimedOut has no timeout value for exportBatch.out field '${key}'`);
    return [key, TIMED_OUT_VALUES[key]];
  }));
}

export interface ExporterCallProps {
  readonly exportFn: IFunction;
  /** The exporter action payload (section 5.2). JsonPath values are allowed. */
  readonly payload: Record<string, unknown>;
  readonly resultPath?: string;
  readonly resultSelector?: Record<string, unknown>;
}

/** A short exporter action (`acquire`, `summarise`, `release`, `commit`). */
export function exporterCall(scope: Construct, id: string, props: ExporterCallProps): LambdaInvoke {
  const task = new LambdaInvoke(scope, id, {
    lambdaFunction: props.exportFn,
    payloadResponseOnly: true,
    payload: TaskInput.fromObject(props.payload),
    retryOnServiceExceptions: false, // replaced by the 2 retriers below
    taskTimeout: Timeout.duration(SYNC_TIMING.shortTaskTimeout),
    resultPath: props.resultPath,
    resultSelector: props.resultSelector,
  });
  task.addRetry(LAMBDA_SERVICE_RETRY);
  task.addRetry(EXPORTER_BUSY_RETRY);
  return task;
}

export interface ReleaseLockProps {
  readonly exportFn: IFunction;
  readonly source: string;
  /** A JsonPath expression, for example `States.Format('export#{}', $$.Execution.Name)`. */
  readonly owner: string;
}

/**
 * Removes this run's hold on `lock#<source>`. The exporter deletes the lock only when `owner` holds
 * it, so a release after another run took over does nothing. Used for every release state:
 * `RemoveLock-<s>`, `ReleaseLockOnFailure-<s>`, `ReleaseOnAbort-<s>`, IngestAll's `ReleaseLock`.
 */
export function releaseLock(scope: Construct, id: string, props: ReleaseLockProps): LambdaInvoke {
  return exporterCall(scope, id, {
    exportFn: props.exportFn,
    payload: { action: 'release', owner: props.owner, source: props.source },
    resultPath: JsonPath.DISCARD,
  });
}

export interface NotifyProps {
  readonly topic: ITopic;
  /** Fixed per state, for example `RAG sync: export failed (gitlab)`. */
  readonly subject: string;
  readonly source: string;
}

/**
 * 1 OpsAlerts email (section 5.5): `{source, error, execution}`, no Cause and no state. It reads
 * `$.error.Error`, so every path into it must set `$.error` (a Catch, or the seed in `exportBranch`).
 */
export function notify(scope: Construct, id: string, props: NotifyProps): SnsPublish {
  const task = new SnsPublish(scope, id, {
    topic: props.topic,
    subject: props.subject,
    message: TaskInput.fromObject({
      source: props.source,
      error: JsonPath.stringAt('$.error.Error'),
      execution: JsonPath.stringAt('$$.Execution.Id'),
    }),
    resultPath: JsonPath.DISCARD,
  });
  task.addRetry(SNS_RETRY);
  return task;
}

export interface ExportBranchProps {
  readonly source: string;
  readonly exportFn: IFunction;
  readonly topic: ITopic;
}

/**
 * 1 ExportAll Parallel branch (section 4.2, 12 states). It adds the export hold, exports every
 * batch of the plan in order, summarises, removes the hold, and ends in a Pass with the outcome:
 * `{source, outcome, export}`, `{source, outcome: "skipped"}` or `{source, outcome: "failed"}`.
 * It never fails the Parallel state.
 */
export function exportBranch(scope: Construct, props: ExportBranchProps): IChainable {
  const { source: s, exportFn, topic } = props;
  const owner = JsonPath.format('export#{}', JsonPath.stringAt('$$.Execution.Name'));

  const failed = new Pass(scope, `Failed-${s}`, { parameters: { source: s, outcome: 'failed' } });
  const skipped = new Pass(scope, `Skipped-${s}`, { parameters: { source: s, outcome: 'skipped' } });

  const notifyFailure = notify(scope, `NotifyFailure-${s}`, { topic, subject: `RAG sync: export failed (${s})`, source: s });
  notifyFailure.addCatch(failed, { resultPath: JsonPath.DISCARD }).next(failed);

  const releaseOnFailure = releaseLock(scope, `ReleaseLockOnFailure-${s}`, { exportFn, source: s, owner });
  releaseOnFailure.addCatch(notifyFailure, { resultPath: '$.error' }).next(notifyFailure);

  const done = new Pass(scope, `Done-${s}`, {
    parameters: { source: s, outcome: JsonPath.stringAt('$.summary.outcome'), export: JsonPath.objectAt('$.summary.export') },
  });
  const removeLock = releaseLock(scope, `RemoveLock-${s}`, { exportFn, source: s, owner });
  removeLock.addCatch(notifyFailure, { resultPath: '$.error' }).next(done);

  const outcome = '$.summary.outcome';
  const sourceOutcome = new Choice(scope, `SourceOutcome?-${s}`)
    .when(
      Condition.and(
        Condition.isPresent(outcome),
        Condition.or(Condition.stringEquals(outcome, 'ok'), Condition.stringEquals(outcome, 'incomplete')),
        Condition.isPresent('$.summary.export'),
      ),
      removeLock,
    )
    .otherwise(releaseOnFailure);

  const summarise = exporterCall(scope, `Summarise-${s}`, {
    exportFn,
    payload: {
      action: 'summarise', owner, source: s,
      startedAt: JsonPath.stringAt('$$.Execution.StartTime'),
      batches: JsonPath.listAt('$.lock.batches'),
    },
    resultPath: '$.summary',
  });
  summarise.addCatch(releaseOnFailure, { resultPath: '$.error' }).next(sourceOutcome);

  // A Lambda timeout is a normal error here (D7), so no Lambda service retry: the call may have
  // run. Only a refused call (it never ran) is retried.
  const exportBatch = new LambdaInvoke(scope, `ExportBatch-${s}`, {
    lambdaFunction: exportFn,
    payloadResponseOnly: true,
    retryOnServiceExceptions: false,
    taskTimeout: Timeout.duration(SYNC_TIMING.exportBatchTaskTimeout),
  });
  exportBatch.addRetry(EXPORTER_BUSY_RETRY);
  // D-136 (ING-1): a timeout ends only this batch. The Pass returns the contract's `exportBatch.out`
  // fields (`batch_result`, ingestion/common/protocol.py) with `complete: false`, so later batches still run, `summarise`
  // gives `incomplete` and IngestAll ingests without a last complete sync (D-27). The checkpoint keeps the
  // progress (D7). A Lambda timeout is `Sandbox.Timedout` (`Lambda.Unknown` in older runtimes); a Task
  // timeout is `States.Timeout`, which `States.TaskFailed` does not match. Every other error (for
  // example `LockLost`) still fails the Map and releases the lock. A Task timeout can leave the call
  // running; the next batch then waits in EXPORTER_BUSY_RETRY (reserved concurrency 1).
  const batchTimedOut = new Pass(scope, `BatchTimedOut-${s}`, {
    parameters: timedOutBatchResult(syncProtocol.actions.exportBatch.out),
  });
  exportBatch.addCatch(batchTimedOut, { errors: ['Sandbox.Timedout', 'Lambda.Unknown', 'States.Timeout'], resultPath: JsonPath.DISCARD });
  // 1 iteration per batch, in plan order. The results replace the plan, so the state never holds both.
  const exportBatches = new Map(scope, `ExportBatches-${s}`, {
    itemsPath: '$.lock.batches',
    maxConcurrency: 1,
    itemSelector: {
      action: 'exportBatch', owner, source: s,
      index: JsonPath.numberAt('$$.Map.Item.Value.index'),
      scopes: JsonPath.listAt('$$.Map.Item.Value.scopes'),
    },
    resultPath: '$.lock.batches',
  }).itemProcessor(exportBatch);
  exportBatches.addCatch(releaseOnFailure, { resultPath: '$.error' }).next(summarise);

  const lockAcquired = '$.lock.acquired';
  const acquired = new Choice(scope, `Acquired?-${s}`)
    .when(
      Condition.and(Condition.isPresent(lockAcquired), Condition.booleanEquals(lockAcquired, true), Condition.isPresent('$.lock.batches[0]')),
      exportBatches,
    )
    .when(Condition.and(Condition.isPresent(lockAcquired), Condition.booleanEquals(lockAcquired, false)), skipped)
    .otherwise(releaseOnFailure);

  const addLock = exporterCall(scope, `AddLock-${s}`, {
    exportFn,
    payload: { action: 'acquire', owner, source: s, plan: true },
    // `error` seeds the error name for the paths that reach NotifyFailure from a Choice default,
    // not from a Catch. Without it NotifyFailure would read a missing `$.error.Error`, and
    // Step Functions ends the execution with States.Runtime, which no Catch can take.
    resultSelector: { lock: JsonPath.objectAt('$'), error: { Error: 'UnexpectedResult' } },
    resultPath: '$',
  });
  addLock.addCatch(skipped, { errors: ['Lambda.TooManyRequestsException'], resultPath: JsonPath.DISCARD });
  addLock.addCatch(releaseOnFailure, { resultPath: '$.error' });
  return addLock.next(acquired);
}
