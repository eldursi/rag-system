// IngestSource: queue-driven indexing (ADR-0022), after the AWS sample "automatic sync for Bedrock
// Knowledge Bases", adapted to batch exports. Each source's export sends 1 ingestion request
// (`ingestionRequest` in contracts/sync-protocol.contract.json) to 1 standard SQS queue after its whole
// export. 1 Lambda consumer (ingestion/sync_consumer) starts 1 run of this machine per request, named
// `<source>-<export id>`, so a duplicate message starts nothing new.
//
// The machine keeps only the waits, the poll and the native Bedrock read; each decision is 1 idempotent
// step of the `sync_ingest` Lambda (ingestion/sync_ingest):
//   PrepareIngestion → StartOrResumeIngestion → Started? ─busy→ WaitCapacity (300 s) → StartOrResumeIngestion
//                                                      └job→ WaitJob (60 s) → GetJob → JobEnded? ─no→ WaitJob
//                                                                                              └yes→ FinaliseIngestion → Done
// Any error → Notify (1 email) → Failed. The workflow never releases the lock: `sync_ingest` releases it
// only where the job outcome is known, so an unknown outcome keeps the lock until it expires (D-134).
// Tests: tests/ingest-source-construct.test.ts (ASL simulator), ingestion/tests/test_sync_ingest.py.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Duration, Stack } from 'aws-cdk-lib';
import { ComparisonOperator, Metric, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Code, Function as LambdaFunction, Runtime } from 'aws-cdk-lib/aws-lambda';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import {
  Choice, Condition, CustomState, DefinitionBody, Fail, JsonPath, LogLevel, Pass, QueryLanguage, Result, StateMachine, StateMachineType, Succeed,
  TaskInput, Timeout, Wait, WaitTime,
} from 'aws-cdk-lib/aws-stepfunctions';
import { CallAwsService, LambdaInvoke } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { executionAlarms, opsAlarm } from './ops-alarm.js';
import { LAST_COMPLETE_SYNC_METRIC_NAME, SYNC_METRIC_NAMESPACE, notify } from './sync-steps.js';
import {
  DYNAMO_LOCK_RETRY, FRESHNESS_ALARM_EVALUATION_PERIODS, FRESHNESS_ALARM_PERIOD, FRESHNESS_ALARM_WINDOW_HOURS, GET_JOB_RETRY,
  INGEST_STEP_RETRY, LAMBDA_SERVICE_RETRY, SOURCE_LOCK, SYNC_TIMING,
} from './sync-timing.js';

const INGESTION_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'ingestion');
const ASSET_EXCLUDE = ['tests', '**/__pycache__', '*.md', 'requirements.txt', '.venv', '.pytest_cache'];

export interface IngestSourceProps {
  readonly knowledgeBaseId: string;
  /** Every configured source and its data source. The capacity check reads them all. */
  readonly sources: readonly { readonly name: string; readonly dataSourceId: string }[];
  /** The control table: lock and last complete sync items. */
  readonly controlTable: ITable;
  readonly opsTopic: ITopic;
}

export class IngestSource extends Construct {
  readonly stateMachine: StateMachine;
  readonly queue: Queue;
  readonly deadLetterQueue: Queue;

  constructor(scope: Construct, id: string, props: IngestSourceProps) {
    super(scope, id);
    const { sources, opsTopic: topic, knowledgeBaseId: kbId, controlTable } = props;
    if (sources.length === 0) throw new Error('IngestSource needs at least one configured source');
    const kbArn = Stack.of(this).formatArn({ service: 'bedrock', resource: 'knowledge-base', resourceName: kbId });
    const codeFor = (handler: string) => Code.fromAsset(INGESTION_DIR, {
      exclude: [...ASSET_EXCLUDE, ...['gitlab_export', 'confluence_export', 'cleanup_removed_scopes',
        'accept_ingestion_request', 'commit_ingestion', 'sync_consumer'].filter((part) => part !== handler)],
    });

    const acceptFn = new LambdaFunction(this, 'AcceptFn', {
      runtime: Runtime.PYTHON_3_14, code: codeFor('accept_ingestion_request'), handler: 'accept_ingestion_request.handler.lambda_handler',
      timeout: SYNC_TIMING.shortTaskTimeout,
      environment: {
        DATA_SOURCES: JSON.stringify(Object.fromEntries(sources.map((s) => [s.name, s.dataSourceId]))),
        CONTROL_TABLE_NAME: controlTable.tableName,
        SOURCE_LOCK_SECONDS: String(SOURCE_LOCK.toSeconds()),
      },
      logGroup: opsLogGroup(this, 'AcceptLogs'),
    });
    const commitFn = new LambdaFunction(this, 'CommitFn', {
      runtime: Runtime.PYTHON_3_14, code: codeFor('commit_ingestion'), handler: 'commit_ingestion.handler.lambda_handler',
      timeout: SYNC_TIMING.shortTaskTimeout,
      environment: { CONTROL_TABLE_NAME: controlTable.tableName, SOURCE_LOCK_SECONDS: String(SOURCE_LOCK.toSeconds()) },
      logGroup: opsLogGroup(this, 'CommitLogs'),
    });
    acceptFn.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:PutItem'], resources: [controlTable.tableArn],
      conditions: {
        'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': sources.map((s) => `lock#${s.name}`) },
        Null: { 'dynamodb:LeadingKeys': 'false' },
      },
    }));
    commitFn.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem'],
      resources: [controlTable.tableArn],
      conditions: {
        'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': sources.flatMap((s) => [`lock#${s.name}`, `source#${s.name}`]) },
        Null: { 'dynamodb:LeadingKeys': 'false' },
      },
    }));
    const run = JsonPath.stringAt('$$.Execution.Name');
    const step = (sid: string, lambdaFunction: LambdaFunction, payload: Record<string, unknown>, resultPath: string) => {
      const task = new LambdaInvoke(this, sid, {
        lambdaFunction, payloadResponseOnly: true, retryOnServiceExceptions: false,
        payload: TaskInput.fromObject({ run, ...payload }), resultPath,
        taskTimeout: Timeout.duration(SYNC_TIMING.shortTaskTimeout),
      });
      task.addRetry(LAMBDA_SERVICE_RETRY);
      task.addRetry(INGEST_STEP_RETRY);
      return task;
    };

    // The 1 failure end: 1 email with the source, the error name and the run (D26).
    const failed = new Fail(this, 'Failed', { error: 'IngestFailed', cause: 'See the email from Notify' });
    const notifyFailure = notify(this, 'Notify', { topic, subject: 'RAG sync: ingest failed', source: JsonPath.stringAt('$.request.source') });
    notifyFailure.addCatch(failed, { resultPath: JsonPath.DISCARD }).next(failed);
    const toNotify = { resultPath: '$.error' };

    const done = new Succeed(this, 'Done');
    const heartbeatFailed = new Pass(this, 'HeartbeatFailed', { result: Result.fromObject({ Error: 'HeartbeatFailed' }), resultPath: '$.error' }).next(notifyFailure);
    const heartbeat = new CustomState(this, 'PublishHeartbeat', { stateJson: {
      Type: 'Task', Resource: 'arn:aws:states:::aws-sdk:cloudwatch:putMetricData',
      Parameters: { Namespace: SYNC_METRIC_NAMESPACE, MetricData: [{ MetricName: LAST_COMPLETE_SYNC_METRIC_NAME,
        Dimensions: [{ Name: 'Source', 'Value.$': '$.request.source' }], Value: 1, Unit: 'Count' }] },
      ResultPath: null, TimeoutSeconds: SYNC_TIMING.shortTaskTimeout.toSeconds(),
    } });
    heartbeat.addRetry({ errors: ['States.ALL'], maxAttempts: 3, interval: Duration.seconds(5), backoffRate: 2 });
    heartbeat.addCatch(heartbeatFailed, { resultPath: JsonPath.DISCARD }).next(done);
    const finish = step('CommitIngestion', commitFn, { request: JsonPath.objectAt('$.request'), jobId: JsonPath.stringAt('$.start.jobId') }, '$.finish');
    finish.addCatch(notifyFailure, toNotify).next(heartbeat);

    const releaseTerminal = (name: string): CustomState => {
      const state = new CustomState(this, name, { stateJson: {
        Type: 'Task', Resource: 'arn:aws:states:::dynamodb:deleteItem', Parameters: {
          TableName: controlTable.tableName, Key: { pk: { 'S.$': "States.Format('lock#{}', $.request.source)" } },
          ConditionExpression: 'lockOwner = :me',
          ExpressionAttributeValues: { ':me': { 'S.$': "States.Format('ingest#{}', $$.Execution.Name)" } },
        }, ResultPath: null, TimeoutSeconds: SYNC_TIMING.shortTaskTimeout.toSeconds(),
      } });
      state.addRetry(DYNAMO_LOCK_RETRY);
      state.addCatch(notifyFailure, toNotify);
      return state;
    };
    const releaseIncomplete = releaseTerminal('ReleaseIncomplete').next(done);
    const jobFailed = new Pass(this, 'IngestionJobFailed', { result: Result.fromObject({ Error: 'IngestionJobFailed' }), resultPath: '$.error' });
    const releaseFailed = releaseTerminal('ReleaseFailedJob').next(notifyFailure);
    jobFailed.next(releaseFailed);
    const completeResult = new Choice(this, 'CompleteExport?')
      .when(Condition.booleanEquals('$.request.export.exportComplete', true), finish).otherwise(releaseIncomplete);
    const jobResult = new Choice(this, 'SuccessfulJob?')
      .when(Condition.and(Condition.stringEquals('$.job.Job.Status', 'COMPLETE'),
        Condition.isPresent('$.job.Job.Statistics.NumberOfDocumentsFailed'),
        Condition.numberEquals('$.job.Job.Statistics.NumberOfDocumentsFailed', 0)), completeResult)
      .otherwise(jobFailed);

    // The poll: no limit, the machine timeout is the bound (D18). A transient read error reads again;
    // any other read error is an unknown outcome: email, lock held.
    const waitJob = new Wait(this, 'WaitJob', { time: WaitTime.duration(SYNC_TIMING.pollInterval) });
    const status = '$.job.Job.Status';
    const jobEnded = new Choice(this, 'JobEnded?')
      .when(Condition.and(Condition.isPresent(status), Condition.or(...['COMPLETE', 'FAILED', 'STOPPED'].map((v) => Condition.stringEquals(status, v)))), jobResult)
      .otherwise(waitJob);
    const getJob = new CallAwsService(this, 'GetJob', {
      service: 'bedrockagent', action: 'getIngestionJob', iamAction: 'bedrock:GetIngestionJob', iamResources: [kbArn],
      parameters: { KnowledgeBaseId: kbId, DataSourceId: JsonPath.stringAt('$.prepared.dataSourceId'), IngestionJobId: JsonPath.stringAt('$.start.jobId') },
      resultSelector: { Job: JsonPath.objectAt('$.IngestionJob') }, // FinaliseIngestion reads its statistics
      resultPath: '$.job',
      taskTimeout: Timeout.duration(SYNC_TIMING.getJobTimeout),
    });
    getJob.addRetry(GET_JOB_RETRY);
    getJob.addCatch(waitJob, { errors: [...GET_JOB_RETRY.errors!, 'BedrockAgent.ThrottlingException'], resultPath: JsonPath.DISCARD });
    getJob.addCatch(notifyFailure, toNotify);
    getJob.next(jobEnded);
    // Renew before every poll. Expiry is not evidence that the Bedrock job has stopped.
    const renew = new CustomState(this, 'RenewLock', { stateJson: {
      Type: 'Task', QueryLanguage: 'JSONata', Resource: 'arn:aws:states:::dynamodb:updateItem',
      Arguments: {
        TableName: controlTable.tableName,
        Key: { pk: { S: "{% 'lock#' & $states.input.request.source %}" } },
        UpdateExpression: 'SET lockExpiresAt = :expires',
        ConditionExpression: 'lockOwner = :me',
        ExpressionAttributeValues: {
          ':expires': { S: `{% $fromMillis($toMillis($now()) + ${SOURCE_LOCK.toMilliseconds()}, '[Y0001]-[M01]-[D01]T[H01]:[m01]:[s01]Z') %}` },
          ':me': { S: "{% 'ingest#' & $states.context.Execution.Name %}" },
        },
      },
      Output: '{% $states.input %}', TimeoutSeconds: SYNC_TIMING.shortTaskTimeout.toSeconds(),
    } });
    (renew as unknown as { queryLanguage: QueryLanguage }).queryLanguage = QueryLanguage.JSONATA;
    renew.addRetry(DYNAMO_LOCK_RETRY);
    const lockLost = new Pass(this, 'LockLost', { result: Result.fromObject({ Error: 'LockLost' }), resultPath: '$.error' });
    lockLost.next(notifyFailure);
    renew.addCatch(lockLost, { errors: ['DynamoDB.ConditionalCheckFailedException'], outputs: '{% $states.input %}' });
    renew.addCatch(notifyFailure, { outputs: '{% $merge([$states.input, { "error": $states.errorOutput }]) %}' });
    waitJob.next(renew).next(getJob);

    // Every reconciliation scans all pages. An unknown start is never issued again.
    const resetScan = new Pass(this, 'ResetJobSearch', {
      result: Result.fromObject({ token: '', active: false, matched: '' }), resultPath: '$.scan',
    });
    const list = new CustomState(this, 'ListIngestionJobs', { stateJson: {
      Type: 'Task', QueryLanguage: 'JSONata', Resource: 'arn:aws:states:::aws-sdk:bedrockagent:listIngestionJobs',
      Arguments: `{% $merge([{'KnowledgeBaseId': '${kbId}', 'DataSourceId': $states.input.prepared.dataSourceId, 'MaxResults': 100}, $states.input.scan.token != '' ? {'NextToken': $states.input.scan.token} : {}]) %}`,
      Output: `{% (
        $jobs := $states.result.IngestionJobSummaries;
        $matches := $jobs[Description = $states.context.Execution.Name];
        $match := $exists($matches[0].IngestionJobId) ? $matches[0].IngestionJobId : $states.input.scan.matched;
        $active := $states.input.scan.active or $count($jobs[(Status = 'STARTING' or Status = 'IN_PROGRESS' or Status = 'STOPPING') and Description != $states.context.Execution.Name]) > 0;
        $token := $exists($states.result.NextToken) ? $states.result.NextToken : '';
        $merge([$states.input, {'scan': {'token': $token, 'active': $active, 'matched': $match}}])
      ) %}`,
      TimeoutSeconds: SYNC_TIMING.getJobTimeout.toSeconds(),
    } });
    (list as unknown as { queryLanguage: QueryLanguage }).queryLanguage = QueryLanguage.JSONATA;
    list.addRetry(GET_JOB_RETRY);
    list.addCatch(notifyFailure, { outputs: '{% $merge([$states.input, { "error": $states.errorOutput }]) %}' });
    resetScan.next(list);
    const adopt = new Pass(this, 'AdoptJob', {
      parameters: { 'jobId.$': '$.scan.matched' }, resultPath: '$.start',
    }).next(waitJob);
    const waitCapacity = new Wait(this, 'WaitCapacity', { time: WaitTime.duration(SYNC_TIMING.capacityWait) }).next(resetScan);
    const waitUnresolved = new Wait(this, 'WaitUnresolved', { time: WaitTime.duration(Duration.seconds(30)) }).next(resetScan);
    const unresolved = new Pass(this, 'MarkUnresolvedStart', {
      result: Result.fromObject({ unresolved: true, checks: 0 }), resultPath: '$.mode',
    }).next(waitUnresolved);
    const countUnresolved = new Pass(this, 'CountUnresolved', {
      parameters: { unresolved: true, 'checks.$': 'States.MathAdd($.mode.checks, 1)' }, resultPath: '$.mode',
    });
    const unresolvedFailed = new Pass(this, 'StartUnresolved', {
      result: Result.fromObject({ Error: 'StartUnresolved' }), resultPath: '$.error',
    }).next(notifyFailure);
    countUnresolved.next(new Choice(this, 'MoreUnresolvedChecks?')
      .when(Condition.numberLessThan('$.mode.checks', 10), waitUnresolved).otherwise(unresolvedFailed));
    const releaseRefused = new CustomState(this, 'ReleaseRefusedStart', { stateJson: {
      Type: 'Task', Resource: 'arn:aws:states:::dynamodb:deleteItem',
      Parameters: {
        TableName: controlTable.tableName, Key: { pk: { 'S.$': "States.Format('lock#{}', $.request.source)" } },
        ConditionExpression: 'lockOwner = :me',
        ExpressionAttributeValues: { ':me': { 'S.$': "States.Format('ingest#{}', $$.Execution.Name)" } },
      }, ResultPath: null, TimeoutSeconds: SYNC_TIMING.shortTaskTimeout.toSeconds(),
    } });
    releaseRefused.addRetry(DYNAMO_LOCK_RETRY);
    releaseRefused.addCatch(notifyFailure, { resultPath: JsonPath.DISCARD }).next(notifyFailure);
    const startJob = new CallAwsService(this, 'StartIngestionJob', {
      service: 'bedrockagent', action: 'startIngestionJob', iamAction: 'bedrock:StartIngestionJob', iamResources: [kbArn],
      parameters: {
        KnowledgeBaseId: kbId, DataSourceId: JsonPath.stringAt('$.prepared.dataSourceId'),
        ClientToken: JsonPath.hash(run, 'SHA-256'), Description: run,
      },
      resultSelector: { 'jobId.$': '$.IngestionJob.IngestionJobId' }, resultPath: '$.start',
      taskTimeout: Timeout.duration(SYNC_TIMING.getJobTimeout),
    });
    startJob.addRetry({ errors: ['BedrockAgent.ThrottlingException'], maxAttempts: 4, interval: Duration.seconds(2), backoffRate: 2 });
    startJob.addCatch(resetScan, { errors: ['BedrockAgent.ThrottlingException'], resultPath: JsonPath.DISCARD });
    startJob.addCatch(waitCapacity, { errors: ['BedrockAgent.ConflictException', 'BedrockAgent.ServiceQuotaExceededException'], resultPath: JsonPath.DISCARD });
    startJob.addCatch(releaseRefused, { errors: ['BedrockAgent.ValidationException', 'BedrockAgent.AccessDeniedException', 'BedrockAgent.ResourceNotFoundException'], resultPath: '$.error' });
    startJob.addCatch(unresolved, { errors: ['States.ALL'], resultPath: JsonPath.DISCARD });
    startJob.next(waitJob);
    const evaluateScan = new Choice(this, 'EvaluateJobSearch')
      .when(Condition.not(Condition.stringEquals('$.scan.token', '')), list)
      // Unresolved start (9.3): adopt a match, else check again; never start a 2nd time.
      .when(Condition.and(Condition.booleanEquals('$.mode.unresolved', true),
        Condition.not(Condition.stringEquals('$.scan.matched', ''))), adopt)
      .when(Condition.booleanEquals('$.mode.unresolved', true), countUnresolved)
      // Fresh start: another run's active job comes first; never start or adopt beside it.
      .when(Condition.booleanEquals('$.scan.active', true), waitCapacity)
      .when(Condition.not(Condition.stringEquals('$.scan.matched', '')), adopt)
      .otherwise(startJob);
    list.next(evaluateScan);
    const initialMode = new Pass(this, 'InitialMode', { result: Result.fromObject({ unresolved: false, checks: 0 }), resultPath: '$.mode' }).next(resetScan);
    const begin = step('AcceptIngestionRequest', acceptFn, { request: JsonPath.objectAt('$.request') }, '$.prepared');
    begin.addCatch(notifyFailure, toNotify).next(initialMode);

    this.stateMachine = new StateMachine(this, 'Machine', {
      stateMachineType: StateMachineType.STANDARD,
      definitionBody: DefinitionBody.fromChainable(begin),
      timeout: SYNC_TIMING.ingestTimeout, // a backstop only (D19)
      logs: { destination: opsLogGroup(this, 'Logs'), level: LogLevel.ERROR },
    });
    this.stateMachine.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:UpdateItem', 'dynamodb:DeleteItem'], resources: [controlTable.tableArn],
      conditions: {
        'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': sources.map((s) => `lock#${s.name}`) },
        Null: { 'dynamodb:LeadingKeys': 'false' },
      },
    }));
    this.stateMachine.addToRolePolicy(new PolicyStatement({ actions: ['bedrock:ListIngestionJobs'], resources: [kbArn] }));
    this.stateMachine.addToRolePolicy(new PolicyStatement({
      actions: ['cloudwatch:PutMetricData'], resources: ['*'],
      conditions: { StringEquals: { 'cloudwatch:namespace': SYNC_METRIC_NAMESPACE } },
    }));
    executionAlarms(this, this.stateMachine, topic, 'IngestSource');

    // The AWS sample's buffer: a standard SQS queue -> Lambda, with a DLQ after 5 receives.
    this.deadLetterQueue = new Queue(this, 'Dlq', { retentionPeriod: Duration.days(14), enforceSSL: true });
    this.queue = new Queue(this, 'Requests', {
      retentionPeriod: Duration.days(14), enforceSSL: true,
      visibilityTimeout: SYNC_TIMING.queueVisibility,
      deadLetterQueue: { queue: this.deadLetterQueue, maxReceiveCount: SYNC_TIMING.maxReceiveCount },
    });
    const consumer = new LambdaFunction(this, 'Consumer', {
      runtime: Runtime.PYTHON_3_14, code: codeFor('sync_consumer'), handler: 'sync_consumer.handler.lambda_handler',
      timeout: SYNC_TIMING.consumerTimeout,
      environment: { STATE_MACHINE_ARN: this.stateMachine.stateMachineArn },
      logGroup: opsLogGroup(this, 'ConsumerLogs'),
    });
    consumer.addEventSource(new SqsEventSource(this.queue, { batchSize: 1 }));
    this.stateMachine.grantStartExecution(consumer);
    this.stateMachine.grantExecution(consumer, 'states:DescribeExecution'); // compare a duplicate's input
    // The consumer runs on every message, so a message waiting over 1 h means it stopped working (not a DLQ case).
    opsAlarm(this, 'QueueAgeAlarm', {
      topic,
      metric: this.queue.metricApproximateAgeOfOldestMessage({ period: Duration.minutes(5), statistic: 'Maximum' }),
      threshold: Duration.hours(1).toSeconds(),
      alarmDescription: 'An ingestion request has waited over 1 h in the sync queue - the consumer is not starting IngestSource',
    });
    opsAlarm(this, 'DlqAlarm', {
      topic,
      metric: this.deadLetterQueue.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }),
      threshold: 1,
      alarmDescription: 'An ingestion request reached the sync DLQ - no ingestion ran for that export (RUNBOOK: replay)',
    });

    // D-40: the freshness alarm per source watches the heartbeat's SILENCE. BREACHING is load-bearing:
    // the metric is published only after a commit.
    for (const { name } of sources) {
      opsAlarm(this, `SourceFreshnessAlarm-${name}`, {
        topic,
        metric: new Metric({
          namespace: SYNC_METRIC_NAMESPACE, metricName: LAST_COMPLETE_SYNC_METRIC_NAME, dimensionsMap: { Source: name },
          statistic: 'Sum', period: FRESHNESS_ALARM_PERIOD,
        }),
        threshold: 1,
        comparisonOperator: ComparisonOperator.LESS_THAN_THRESHOLD,
        evaluationPeriods: FRESHNESS_ALARM_EVALUATION_PERIODS,
        treatMissingData: TreatMissingData.BREACHING,
        alarmDescription:
          `No verified ${name} last complete sync for ${FRESHNESS_ALARM_WINDOW_HOURS}h - /query still answers, and reports ` +
          'the index stale once it passes indexWarnAfterHours (D-75). Covers a failed, held, incomplete, interrupted or ' +
          'repeatedly skipped sync AND a schedule that never fired.',
      });
    }
  }
}
