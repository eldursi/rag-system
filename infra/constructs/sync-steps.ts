// Sync steps: the shared pieces of the 2 sync machines (D-133, ADR-0022). `exportSource` is the 1 Map
// item ExportAll runs for every configured source; `notify` is the 1 email both machines send.
// Tests: tests/architecture/sync-machines.architecture.test.ts.
// Rules: every exporter Task has a 30 s attempt timeout (ExportBatch: 960 s), LAMBDA_SERVICE_RETRY and
// EXPORTER_BUSY_RETRY (section 3.4: with reserved concurrency 1, a refused call never ran, so the
// retry is safe); every Choice comparison sits behind IsPresent; every email holds only the source,
// the error name and the execution ARN (D26).
import {
  Choice, Condition, CustomState, JsonPath, Map, Pass, TaskInput, type IChainable, type RetryProps,
} from 'aws-cdk-lib/aws-stepfunctions';
import { SnsPublish, SqsSendMessage } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import type { IQueue } from 'aws-cdk-lib/aws-sqs';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import syncProtocol from '../../contracts/sync-protocol.contract.json' with { type: 'json' };
import { COMPLETION_RETRY, EXPORTER_BUSY_RETRY, LAMBDA_SERVICE_RETRY, SNS_RETRY, SYNC_TIMING } from './sync-timing.js';

// The last complete sync heartbeat (D-40). The DynamoDB last complete sync is what /query reads, but a CloudWatch alarm
// cannot read an item, so sync_ingest publishes this metric after the commit only, and the
// freshness alarm watches its SILENCE.
export const SYNC_METRIC_NAMESPACE = 'RagIngestion/Sync';
export const LAST_COMPLETE_SYNC_METRIC_NAME = 'LastCompleteSyncUpdated';

/** 1 configured source: its name, its exporter Lambda and its KB data source. */
export interface SyncBranch {
  readonly name: string; // e.g. 'gitlab'
  readonly exportFn: IFunction;
  readonly dataSourceId: string;
}

/** The ingestion request every source sends (ADR-0022): `ingestionRequest` in the sync contract. */
export const INGESTION_REQUEST = syncProtocol.ingestionRequest;

/** The value of each `exportBatch` result field when the batch timed out (`BatchTimedOut`). */
const TIMED_OUT_VALUES: Readonly<Record<string, unknown>> = {
  index: JsonPath.numberAt('$.payload.index'), complete: false, heldBack: 0, stale: 0, killed: true,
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

export interface NotifyProps {
  readonly topic: ITopic;
  /** Fixed per state, for example `RAG sync: export failed`. */
  readonly subject: string;
  /** A literal or a JsonPath. */
  readonly source: string;
}

/**
 * 1 OpsAlerts email (section 5.5): `{source, error, execution}`, no Cause and no state. It reads
 * `$.error.Error`, so every path into it must set `$.error` (a Catch).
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

/** The export owner: 1 per ExportAll run, the same for every source (each source has its own lock). */
export const EXPORT_OWNER = "States.Format('export#{}', $$.Execution.Name)";

interface ExporterTaskOptions {
  /** The whole payload from this path (ExportBatch), instead of a payload object. */
  readonly payloadPath?: string;
  /** Without it, the result is discarded. */
  readonly resultPath?: string;
  /** The Task output is the Lambda's answer itself (ExportBatch: the batch result). */
  readonly outputPayload?: boolean;
  readonly timeoutSeconds?: number;
  readonly retries?: readonly RetryProps[];
}

/**
 * 1 exporter action on the item's own exporter Lambda. The function comes from `$.functionArn`, which
 * only ExportAll's `Sources` Pass writes (configuration, D2); the payload carries the action.
 */
function exporterTask(scope: Construct, id: string, payload: Record<string, unknown>, opts: ExporterTaskOptions = {}): CustomState {
  const state: Record<string, unknown> = {
    Type: 'Task', Resource: 'arn:aws:states:::lambda:invoke', // eu-west-1 only (rule 1)
    Parameters: opts.payloadPath
      ? { 'FunctionName.$': '$.functionArn', 'Payload.$': opts.payloadPath }
      : { 'FunctionName.$': '$.functionArn', Payload: payload },
    TimeoutSeconds: opts.timeoutSeconds ?? SYNC_TIMING.shortTaskTimeout.toSeconds(),
  };
  if (opts.outputPayload) state.OutputPath = '$.Payload';
  else {
    state.ResultSelector = { 'out.$': '$.Payload' };
    state.ResultPath = opts.resultPath ?? null;
  }
  const task = new CustomState(scope, id, { stateJson: state });
  for (const retry of opts.retries ?? [LAMBDA_SERVICE_RETRY, EXPORTER_BUSY_RETRY]) task.addRetry(retry);
  return task;
}

export interface ExportSourceProps {
  readonly topic: ITopic;
  /** IngestSource's request queue (ADR-0022). */
  readonly requestQueue: IQueue;
}

/**
 * The ExportAll Map item for 1 source (input `{name, functionArn}`). It takes the source lock, exports
 * every batch of the plan in order, and summarises. `summarise` settles the export: a usable outcome
 * (`ok`, `incomplete`) keeps the lock and sends 1 ingestion request, which hands the lock to
 * IngestSource; `interrupted` and `failed` release the lock inside `summarise`. A held lock is
 * `Skipped` (no email). Any error releases the lock once and sends 1 email. The item never fails, so 1
 * source never stops another. It ends with `{source, outcome}`.
 */
export function exportSource(scope: Construct, props: ExportSourceProps): IChainable {
  const source = JsonPath.stringAt('$.name');
  const failed = new Pass(scope, 'Failed', { parameters: { source, outcome: 'failed' } });
  const notifyFailure = notify(scope, 'NotifyFailure', { topic: props.topic, subject: 'RAG sync: export failed', source });
  notifyFailure.addCatch(failed, { resultPath: JsonPath.DISCARD }).next(failed);
  const releaseOnError = exporterTask(scope, 'ReleaseOnError', { action: 'release', 'owner.$': EXPORT_OWNER, 'source.$': '$.name' });
  releaseOnError.addCatch(notifyFailure, { resultPath: JsonPath.DISCARD }).next(notifyFailure);
  const toRelease = { resultPath: '$.error' };

  const done = new Pass(scope, 'Done', { parameters: { source, outcome: JsonPath.stringAt('$.summary.out.outcome') } });
  const skipped = new Pass(scope, 'Skipped', { parameters: { source, outcome: 'skipped' } });

  // The ingestion request (ADR-0022, `ingestionRequest` in the contract): sent once, after every
  // batch, document, metadata file and checkpoint of this export. A retry sends the same body
  // ($$.State.EnteredTime is fixed across retries), and the consumer's fixed run name makes the
  // duplicate harmless.
  const request: Record<string, unknown> = {
    version: INGESTION_REQUEST.version, source, owner: JsonPath.format('export#{}', JsonPath.stringAt('$$.Execution.Name')),
    exportId: JsonPath.stringAt('$$.Execution.Name'),
    outcome: JsonPath.stringAt('$.summary.out.outcome'),
    export: JsonPath.objectAt('$.summary.out.export'),
    exportStartedAt: JsonPath.stringAt('$$.Execution.StartTime'),
    requestedAt: JsonPath.stringAt('$$.State.EnteredTime'),
    correlationId: JsonPath.stringAt('$$.Execution.Id'),
  };
  const missing = INGESTION_REQUEST.keys.filter((k) => !(k in request));
  if (missing.length > 0 || Object.keys(request).length !== INGESTION_REQUEST.keys.length) {
    throw new Error(`the ingestion request does not match the contract keys: ${missing.join(', ')}`);
  }
  const sendRequest = new SqsSendMessage(scope, 'SendIngestionRequest', {
    queue: props.requestQueue, messageBody: TaskInput.fromObject(request), resultPath: JsonPath.DISCARD,
  });
  sendRequest.addRetry(COMPLETION_RETRY);
  sendRequest.addCatch(releaseOnError, toRelease).next(done);

  const outcome = '$.summary.out.outcome';
  const usable = new Choice(scope, 'Usable?')
    .when(Condition.and(
      Condition.isPresent(outcome), Condition.isPresent('$.summary.out.export'),
      Condition.or(...INGESTION_REQUEST.outcomes.map((o) => Condition.stringEquals(outcome, o))),
    ), sendRequest)
    .otherwise(done);

  const summarise = exporterTask(scope, 'Summarise', {
    action: 'summarise', 'owner.$': EXPORT_OWNER, 'source.$': '$.name',
    'startedAt.$': '$$.Execution.StartTime', 'batches.$': '$.batches',
  }, { resultPath: '$.summary' });
  summarise.addCatch(releaseOnError, toRelease).next(usable);

  // 1 call per batch, in plan order. D-136 and ADR-0022: a timeout ends only this batch; the Pass returns
  // the contract's `exportBatch.out` fields with `killed: true`, later batches still run, and `summarise`
  // gives `interrupted` (no ingestion; the next export repairs a torn body and metadata pair). A Lambda
  // timeout is `Sandbox.Timedout` (`Lambda.Unknown` in older runtimes); a Task timeout is `States.Timeout`.
  // A refused call never ran, so only that is retried. Every other error (for example `LockLost`) fails
  // the Map and releases the lock.
  const exportBatch = exporterTask(scope, 'ExportBatch', {}, {
    payloadPath: '$.payload', outputPayload: true,
    timeoutSeconds: SYNC_TIMING.exportBatchTaskTimeout.toSeconds(), retries: [EXPORTER_BUSY_RETRY],
  });
  const batchTimedOut = new Pass(scope, 'BatchTimedOut', { parameters: timedOutBatchResult(syncProtocol.actions.exportBatch.out) });
  exportBatch.addCatch(batchTimedOut, { errors: ['Sandbox.Timedout', 'Lambda.Unknown', 'States.Timeout'], resultPath: JsonPath.DISCARD });
  const exportBatches = new Map(scope, 'ExportBatches', {
    itemsPath: '$.lock.out.batches',
    maxConcurrency: 1,
    itemSelector: {
      functionArn: JsonPath.stringAt('$.functionArn'),
      payload: {
        action: 'exportBatch', owner: JsonPath.format('export#{}', JsonPath.stringAt('$$.Execution.Name')), source,
        index: JsonPath.numberAt('$$.Map.Item.Value.index'), scopes: JsonPath.listAt('$$.Map.Item.Value.scopes'),
      },
    },
    resultPath: '$.batches',
  }).itemProcessor(exportBatch);
  exportBatches.addCatch(releaseOnError, toRelease).next(summarise);

  const addLock = exporterTask(scope, 'AddLock', { action: 'acquire', 'owner.$': EXPORT_OWNER, 'source.$': '$.name', plan: true }, { resultPath: '$.lock' });
  // Another run holds the lock, or the exporter refused the call (it is running for another run): skip.
  addLock.addCatch(skipped, { errors: ['SourceBusy', 'Lambda.TooManyRequestsException'], resultPath: JsonPath.DISCARD });
  addLock.addCatch(releaseOnError, toRelease);
  return addLock.next(exportBatches);
}
