// ExportSource: the export sync machine (ticket 01 of resumable-per-scope-export, ADR-0022). 1 definition;
// 1 EventBridge Scheduler schedule per source starts 1 execution with input `{"source": "<name>"}`. No
// execution waits for another source. Each usable export sends 1 ingestion request to IngestSource's
// SQS queue. Tests: tests/architecture/sync-machines.architecture.test.ts (paths, in the ASL simulator),
// tests/architecture/sync-cadence.architecture.test.ts (schedules), tests/architecture/sync-alarms.architecture.test.ts.
//
// Path rules (spec sections 3.5, 3.6, 9.2, 9.6):
// - The source configuration comes from the definition (D2): `Route` picks a `Pass` per known source,
//   whose result replaces the input. An unknown source fails before any lock.
// - The lock is a native conditional write (conditions: contracts/source-record.contract.json), owner
//   `export#<execution name>`. Only this execution has that name, so a retried acquire is safe.
// - Release happens at once only where every exporter call has returned. After a failed Map, an exporter
//   call may still run, so that path waits `drainWait` first.
// - A request whose send result is unknown is followed by a release. A request that did arrive is then
//   refused by IngestSource's takeover (owner condition), so no ingestion runs on a released lock.
import { Duration, Stack } from 'aws-cdk-lib';
import { PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { CfnSchedule } from 'aws-cdk-lib/aws-scheduler';
import { Queue, type IQueue } from 'aws-cdk-lib/aws-sqs';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import {
  Choice, Condition, CustomState, DefinitionBody, DistributedMap, Fail, JsonPath, LogLevel, Pass, ProcessorMode, ProcessorType,
  Result, StateMachine, Succeed,
  QueryLanguage, TaskInput, Wait, WaitTime,
} from 'aws-cdk-lib/aws-stepfunctions';
import { SqsSendMessage } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { Construct } from 'constructs';
import sourceRecord from '../../contracts/source-record.contract.json' with { type: 'json' };
import { opsLogGroup } from './log-retention.js';
import { executionAlarms, opsAlarm } from './ops-alarm.js';
import { buildScopeProcessor } from './scope-export-steps.js';
import { EXPORT_OWNER, INGESTION_REQUEST, notify } from './sync-steps.js';
import {
  checkExportBounds, COMPLETION_RETRY, exportDeadlineSeconds, DYNAMO_LOCK_RETRY, LAMBDA_SERVICE_RETRY, SOURCE_LOCK, SYNC_SCHEDULE_EXPRESSION,
  SYNC_TIMING, type SourceExportSettings, type SyncSource,
} from './sync-timing.js';

export interface ExportSourceProps {
  /** 1 entry per configured source. */
  readonly sources: readonly {
    readonly source: SyncSource;
    readonly exportFn: IFunction;
    readonly cleanupFn: IFunction;
    /** The allowlist: 1 Map item per scope. */
    readonly scopes: readonly string[];
    readonly settings: SourceExportSettings;
  }[];
  readonly topic: ITopic;
  /** IngestSource's request queue (ADR-0022). */
  readonly requestQueue: IQueue;
  /** Holds the `lock#<source>` items. */
  readonly controlTable: ITable;
  /** Off while dev uses the source mock or the credentials are not real (context `syncSchedulesEnabled`). */
  readonly schedulesEnabled: boolean;
}

const ISO_SECONDS = "'[Y0001]-[M01]-[D01]T[H01]:[m01]:[s01]Z'"; // the format of `utc_iso` (ingestion/common/engine.py)
const LOCK_CONDITIONS = sourceRecord.lock.conditions;

/**
 * The completion of 1 source (spec 3.6), as JSONata over the scope results and the cleanup status. A killed
 * scope: `interrupted` (a torn pair is repaired by the next export). A malformed or empty list, or a cleanup
 * that did not end `done` or `more`: `failed`. Every scope stale is a source outage, not a partial export: `failed`
 * (no request, release, email). 1 stale scope keeps the export complete (D-74): the commit marks it partial.
 * An approved scope still claimed after the Map (`cleanup.unrepaired`, a crashed writer's possibly torn pair) is
 * `interrupted`: no request, so a torn pair is never indexed; the next call of that scope repairs it. Otherwise `ok` or `incomplete` (any scope incomplete, or the
 * cleanup round cap), with the summed counts and `snapshotCapturedAt` = the execution start in whole seconds.
 */
const COMPLETION = `{% (
  $r := $states.input.results;
  $c := $states.input.cleanup.status;
  $u := $states.input.cleanup.unrepaired;
  $isCount := function($v) { $type($v) = 'number' and $v >= 0 and $v = $floor($v) };
  $valid := $type($r) = 'array' and $count($r) > 0 and ($c = 'done' or $c = 'more') and $isCount($u) and $count($r[$not(
    outcome = 'killed' or ((outcome = 'complete' or outcome = 'incomplete') and $isCount(heldBack) and $isCount(stale))
  )]) = 0;
  $complete := $valid and $c = 'done' and $count($r[outcome != 'complete']) = 0;
  $allStale := $valid and $count($r[outcome != 'killed' and stale > 0]) = $count($r);
  $summary := ($not($valid) or $allStale) ? { 'outcome': 'failed' }
    : ($count($r[outcome = 'killed']) > 0 or $u > 0) ? { 'outcome': 'interrupted' }
    : {
      'outcome': $complete ? 'ok' : 'incomplete',
      'export': {
        'exportComplete': $complete,
        'snapshotCapturedAt': $fromMillis($toMillis($states.context.Execution.StartTime), ${ISO_SECONDS}),
        'heldBack': $sum($r.heldBack),
        'stale': $sum($r.stale)
      }
    };
  $merge([$states.input, { 'summary': $summary }])
) %}`;

export class ExportSource extends Construct {
  readonly stateMachine: StateMachine;

  constructor(scope: Construct, id: string, props: ExportSourceProps) {
    super(scope, id);
    const { sources, topic, requestQueue, controlTable } = props;
    const source = JsonPath.stringAt('$.source');

    // Ends.
    const exportFailed = new Fail(this, 'ExportFailed', { error: 'ExportFailed' });
    const skipped = new Succeed(this, 'Skipped');
    const interrupted = new Succeed(this, 'Interrupted');
    const requestSent = new Succeed(this, 'RequestSent');

    // Failure: 1 email, then the execution fails. Every path here has set `$.error`.
    const notifyFailure = notify(this, 'NotifyFailure', { topic, subject: 'RAG sync: export failed', source });
    notifyFailure.addCatch(exportFailed, { resultPath: JsonPath.DISCARD }).next(exportFailed);

    // Native release (owner condition). A lock that is no longer ours is left alone; another failure
    // still emails, because the source then stays locked until the lock expires.
    const releaseLock = (stateId: string): CustomState => {
      const state = new CustomState(this, stateId, { stateJson: {
        Type: 'Task', Resource: 'arn:aws:states:::dynamodb:deleteItem',
        Parameters: {
          TableName: controlTable.tableName,
          Key: { pk: { 'S.$': "States.Format('lock#{}', $.source)" } },
          ConditionExpression: LOCK_CONDITIONS.release,
          ExpressionAttributeValues: { ':me': { 'S.$': EXPORT_OWNER } },
        },
        ResultPath: null,
        TimeoutSeconds: SYNC_TIMING.shortTaskTimeout.toSeconds(),
      } });
      state.addRetry(DYNAMO_LOCK_RETRY);
      return state;
    };
    const releaseAfterError = releaseLock('ReleaseAfterError');
    releaseAfterError.addCatch(notifyFailure, { errors: ['DynamoDB.ConditionalCheckFailedException'], resultPath: JsonPath.DISCARD });
    releaseAfterError.addCatch(notifyFailure, { resultPath: '$.error' });
    releaseAfterError.next(notifyFailure);
    const releaseInterrupted = releaseLock('ReleaseInterrupted');
    releaseInterrupted.addCatch(interrupted, { errors: ['DynamoDB.ConditionalCheckFailedException'], resultPath: JsonPath.DISCARD });
    releaseInterrupted.addCatch(notifyFailure, { resultPath: '$.error' });
    releaseInterrupted.next(interrupted);
    const drainWait = new Wait(this, 'DrainBeforeRelease', { time: WaitTime.duration(SYNC_TIMING.drainWait) }).next(releaseAfterError);
    // Spec 9.2: a failed Map Run may leave child executions running, and they may start new worker calls.
    // `draining` on the lock makes every later owner check fail (scope worker, cleanup), so only calls already
    // past their check can still write, and the drain outlasts them. A lock that is no longer ours: drain anyway.
    const drainBeforeRelease = new CustomState(this, 'MarkDraining', { stateJson: {
      Type: 'Task', Resource: 'arn:aws:states:::dynamodb:updateItem',
      Parameters: {
        TableName: controlTable.tableName,
        Key: { pk: { 'S.$': "States.Format('lock#{}', $.source)" } },
        UpdateExpression: 'SET draining = :true',
        ConditionExpression: LOCK_CONDITIONS.release,
        ExpressionAttributeValues: { ':me': { 'S.$': EXPORT_OWNER }, ':true': { BOOL: true } },
      },
      ResultPath: null,
      TimeoutSeconds: SYNC_TIMING.shortTaskTimeout.toSeconds(),
    } });
    drainBeforeRelease.addRetry(DYNAMO_LOCK_RETRY);
    drainBeforeRelease.addCatch(drainWait, { resultPath: JsonPath.DISCARD });
    drainBeforeRelease.next(drainWait);
    const toRelease = { resultPath: '$.error' };

    // The ingestion request (ADR-0022): sent once, after every batch. A retry sends the same body
    // ($$.State.EnteredTime is fixed across retries); the consumer's fixed run name makes a duplicate harmless.
    const request: Record<string, unknown> = {
      version: INGESTION_REQUEST.version, source, owner: JsonPath.format('export#{}', JsonPath.stringAt('$$.Execution.Name')),
      exportId: JsonPath.stringAt('$$.Execution.Name'),
      outcome: JsonPath.stringAt('$.summary.outcome'),
      export: JsonPath.objectAt('$.summary.export'),
      exportStartedAt: JsonPath.stringAt('$$.Execution.StartTime'),
      requestedAt: JsonPath.stringAt('$$.State.EnteredTime'),
      correlationId: JsonPath.stringAt('$$.Execution.Id'),
    };
    const missing = INGESTION_REQUEST.keys.filter((k) => !(k in request));
    if (missing.length > 0 || Object.keys(request).length !== INGESTION_REQUEST.keys.length) {
      throw new Error(`the ingestion request does not match the contract keys: ${missing.join(', ')}`);
    }
    const sendRequest = new SqsSendMessage(this, 'SendIngestionRequest', {
      queue: requestQueue, messageBody: TaskInput.fromObject(request), resultPath: JsonPath.DISCARD,
    });
    sendRequest.addRetry(COMPLETION_RETRY);
    sendRequest.addCatch(releaseAfterError, toRelease).next(requestSent); // the Map has returned: no drain

    // Completion (native) and its outcome.
    const completion = jsonataState(this, 'Completion', { Type: 'Pass', Output: COMPLETION });
    const completionFailed = new Pass(this, 'CompletionFailed', { result: Result.fromObject({ Error: 'ExportFailed' }), resultPath: '$.error' });
    completionFailed.next(releaseAfterError);
    const outcome = '$.summary.outcome';
    const usable = new Choice(this, 'Usable?')
      .when(Condition.and(
        Condition.isPresent(outcome), Condition.isPresent('$.summary.export'),
        Condition.or(...INGESTION_REQUEST.outcomes.map((o) => Condition.stringEquals(outcome, o))),
      ), sendRequest)
      .when(Condition.and(Condition.isPresent(outcome), Condition.stringEquals(outcome, 'interrupted')), releaseInterrupted)
      .otherwise(completionFailed);
    completion.next(usable);

    // CleanupRemovedScopes (spec 3.2, 9.5): after the Map, under the lock, before the request. It loops
    // `more` up to `maxCleanupRounds`; at the cap the source is `incomplete`. An error fails the source.
    // A Task timeout (960 s) comes after the Lambda timeout, but drain anyway: release never trusts 1 result.
    const cleanup = new CustomState(this, 'CleanupRemovedScopes', { stateJson: {
      Type: 'Task', Resource: 'arn:aws:states:::lambda:invoke',
      Parameters: { 'FunctionName.$': '$.cleanupArn', Payload: { 'source.$': '$.source', 'owner.$': EXPORT_OWNER } },
      TimeoutSeconds: SYNC_TIMING.exportBatchTaskTimeout.toSeconds(),
      ResultSelector: { 'status.$': '$.Payload.status', 'unrepaired.$': '$.Payload.unrepaired' }, ResultPath: '$.cleanup',
    } });
    cleanup.addRetry(LAMBDA_SERVICE_RETRY);
    cleanup.addCatch(drainBeforeRelease, toRelease);
    const nextCleanupRound = jsonataState(this, 'NextCleanupRound', {
      Type: 'Pass', Output: '{% $merge([$states.input, { "cleanupRound": $states.input.cleanupRound + 1 }]) %}',
    });
    nextCleanupRound.next(cleanup);
    cleanup.next(new Choice(this, 'CleanupMore?')
      .when(Condition.and(Condition.stringEquals('$.cleanup.status', 'more'),
        Condition.numberLessThanJsonPath('$.cleanupRound', '$.maxCleanupRounds')), nextCleanupRound)
      .otherwise(completion));

    // 1 Distributed Map item per scope (spec 2.2): each scope runs as its own Standard child execution with its
    // own history, so the parent's history does not grow with the allowlist. MaxConcurrency comes from the source
    // configuration; Step Functions starts the next scope when a child ends. No batching, no nested Map. A child
    // ends `{scope, outcome, heldBack, stale}`; a Lambda timeout ends only that scope (`killed`). Any child failure
    // fails the Map Run (tolerated failure 0); its other children may still run, so that path marks the lock
    // draining and drains first (9.2).
    const exportScopes = new DistributedMap(this, 'ExportScopes', {
      itemsPath: '$.scopes',
      maxConcurrencyPath: '$.concurrency',
      itemSelector: {
        functionArn: JsonPath.stringAt('$.functionArn'), source,
        scope: JsonPath.stringAt('$$.Map.Item.Value'),
        owner: JsonPath.format('export#{}', JsonPath.stringAt('$$.Execution.Name')),
        round: 0, maxRounds: JsonPath.numberAt('$.maxRounds'), maxWait: JsonPath.numberAt('$.maxWait'),
        deadline: JsonPath.stringAt('$.deadline'),
      },
      resultPath: '$.results',
      label: 'ExportScopes',
    }).itemProcessor(buildScopeProcessor(this), { mode: ProcessorMode.DISTRIBUTED, executionType: ProcessorType.STANDARD });
    exportScopes.addCatch(drainBeforeRelease, toRelease).next(cleanup);

    // Native acquire. JSONata, because the expiry is now + SOURCE_LOCK.
    const owner = "{% 'export#' & $states.context.Execution.Name %}";
    const now = `{% $fromMillis($toMillis($now()), ${ISO_SECONDS}) %}`;
    const addLock = jsonataState(this, 'AddLock', {
      Type: 'Task', Resource: 'arn:aws:states:::dynamodb:putItem',
      Arguments: {
        TableName: controlTable.tableName,
        Item: {
          pk: { S: "{% 'lock#' & $states.input.source %}" },
          lockOwner: { S: owner },
          lockExpiresAt: { S: `{% $fromMillis($toMillis($now()) + ${SOURCE_LOCK.toMilliseconds()}, ${ISO_SECONDS}) %}` },
          acquiredAt: { S: now },
        },
        ConditionExpression: LOCK_CONDITIONS.acquire,
        ExpressionAttributeValues: { ':me': { S: owner } },
      },
      // The export deadline (spec 9.7): execution start + the source's deadlineSeconds.
      Output: `{% $merge([$states.input, { 'deadline': $fromMillis($toMillis($states.context.Execution.StartTime) + $states.input.deadlineSeconds * 1000, ${ISO_SECONDS}) }]) %}`,
      TimeoutSeconds: SYNC_TIMING.shortTaskTimeout.toSeconds(),
    });
    addLock.addRetry(DYNAMO_LOCK_RETRY);
    // Another live run holds the lock: skip (no email). Any other error: release in case an earlier
    // attempt wrote the lock, then email. No exporter call has started, so no drain.
    addLock.addCatch(skipped, { errors: ['DynamoDB.ConditionalCheckFailedException'], outputs: '{% $states.input %}' });
    addLock.addCatch(releaseAfterError, { outputs: '{% $merge([$states.input, { "error": $states.errorOutput }]) %}' });
    addLock.next(exportScopes);

    // Route: the configuration of each source is fixed at synth (D2); the Pass result replaces the input.
    const route = new Choice(this, 'Route');
    for (const { source: name, exportFn, cleanupFn, scopes, settings } of sources) {
      checkExportBounds(name, scopes, settings);
      const config = new Pass(this, `Config-${name}`, { result: Result.fromObject({
        source: name, functionArn: exportFn.functionArn, cleanupArn: cleanupFn.functionArn, scopes: [...scopes],
        concurrency: settings.concurrency, maxRounds: settings.maxRoundsPerScope, maxWait: settings.maxWaitSeconds,
        cleanupRound: 1, maxCleanupRounds: settings.maxCleanupRounds, deadlineSeconds: exportDeadlineSeconds(settings),
      }) });
      route.when(Condition.and(Condition.isPresent('$.source'), Condition.stringEquals('$.source', name)), config.next(addLock));
    }
    route.otherwise(new Fail(this, 'UnknownSource', { error: 'UnknownSource' }));

    this.stateMachine = new StateMachine(this, 'Machine', {
      definitionBody: DefinitionBody.fromChainable(route),
      timeout: SYNC_TIMING.exportTimeout,
      logs: { destination: opsLogGroup(this, 'Logs'), level: LogLevel.ERROR },
    });
    // Each execution calls its own exporter by ARN (`FunctionName.$`), so the grant names every exporter.
    this.stateMachine.addToRolePolicy(new PolicyStatement({
      actions: ['lambda:InvokeFunction'], resources: sources.flatMap((s) => [s.exportFn.functionArn, s.cleanupFn.functionArn]),
    }));
    // The lock items only. ForAllValues is true for a request with no LeadingKeys; the Null condition
    // keeps the grant closed for a key-less action.
    this.stateMachine.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem'], resources: [controlTable.tableArn],
      conditions: {
        'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': sources.map((s) => `lock#${s.source}`) },
        Null: { 'dynamodb:LeadingKeys': 'false' },
      },
    }));
    executionAlarms(this, this.stateMachine, topic, 'ExportSource');

    // D9: 1 EventBridge Scheduler schedule per source, UTC, flexible window off, 2 retries inside 1 h,
    // then the DLQ. Scheduler sends to the DLQ with the schedule's execution role. If Scheduler cannot
    // start the machine, no execution exists to fail: the DLQ alarm is the only signal.
    const dlq = new Queue(this, 'ScheduleDlq', { retentionPeriod: Duration.days(14) });
    const role = new Role(this, 'ScheduleRole', {
      // Confused-deputy guard: only schedules of this account may assume the role.
      assumedBy: new ServicePrincipal('scheduler.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': Stack.of(this).account } },
      }),
    });
    role.addToPolicy(new PolicyStatement({ actions: ['states:StartExecution'], resources: [this.stateMachine.stateMachineArn] }));
    role.addToPolicy(new PolicyStatement({ actions: ['sqs:SendMessage'], resources: [dlq.queueArn] }));
    for (const { source: name } of sources) {
      const schedule = new CfnSchedule(this, `Schedule-${name}`, {
        scheduleExpression: SYNC_SCHEDULE_EXPRESSION,
        scheduleExpressionTimezone: 'UTC',
        flexibleTimeWindow: { mode: 'OFF' },
        state: props.schedulesEnabled ? 'ENABLED' : 'DISABLED',
        target: {
          arn: this.stateMachine.stateMachineArn,
          roleArn: role.roleArn,
          input: JSON.stringify({ source: name }),
          retryPolicy: { maximumRetryAttempts: 2, maximumEventAgeInSeconds: Duration.hours(1).toSeconds() },
          deadLetterConfig: { arn: dlq.queueArn },
        },
      });
      schedule.node.addDependency(role); // the role's policy exists before the first run
    }
    opsAlarm(this, 'ScheduleDlqAlarm', {
      topic,
      metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }),
      threshold: 1,
      alarmDescription: 'EventBridge Scheduler could not start ExportSource - events in the sync schedule DLQ',
    });
  }
}

/**
 * A state in JSONata inside this JSONPath machine. CDK's CustomState passes no query language to the
 * State base class, so its Catch would lose `Output`; setting it here renders `QueryLanguage` and the
 * Catch `Output` (tests/architecture/sync-machines checks both paths in the simulator).
 */
function jsonataState(scope: Construct, id: string, stateJson: Record<string, unknown>): CustomState {
  const state = new CustomState(scope, id, { stateJson });
  (state as unknown as { queryLanguage: QueryLanguage }).queryLanguage = QueryLanguage.JSONATA;
  return state;
}
