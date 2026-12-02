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
  Choice, Condition, DefinitionBody, Fail, JsonPath, LogLevel, StateMachine, StateMachineType, Succeed,
  TaskInput, Timeout, Wait, WaitTime,
} from 'aws-cdk-lib/aws-stepfunctions';
import { CallAwsService, LambdaInvoke } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { executionAlarms, opsAlarm } from './ops-alarm.js';
import { LAST_COMPLETE_SYNC_METRIC_NAME, SYNC_METRIC_NAMESPACE, notify } from './sync-steps.js';
import {
  FRESHNESS_ALARM_EVALUATION_PERIODS, FRESHNESS_ALARM_PERIOD, FRESHNESS_ALARM_WINDOW_HOURS, GET_JOB_RETRY,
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
  readonly stepsFn: LambdaFunction;

  constructor(scope: Construct, id: string, props: IngestSourceProps) {
    super(scope, id);
    const { sources, opsTopic: topic, knowledgeBaseId: kbId, controlTable } = props;
    if (sources.length === 0) throw new Error('IngestSource needs at least one configured source');
    const kbArn = Stack.of(this).formatArn({ service: 'bedrock', resource: 'knowledge-base', resourceName: kbId });
    const code = Code.fromAsset(INGESTION_DIR, { exclude: ASSET_EXCLUDE });

    // The 3 application steps (PrepareIngestion, StartOrResumeIngestion, FinaliseIngestion). Each is
    // idempotent; see sync_ingest/handler.py.
    this.stepsFn = new LambdaFunction(this, 'StepsFn', {
      runtime: Runtime.PYTHON_3_14, code, handler: 'sync_ingest.handler.lambda_handler',
      timeout: SYNC_TIMING.shortTaskTimeout,
      environment: {
        KNOWLEDGE_BASE_ID: kbId,
        DATA_SOURCES: JSON.stringify(Object.fromEntries(sources.map((s) => [s.name, s.dataSourceId]))),
        CONTROL_TABLE_NAME: controlTable.tableName,
        SOURCE_LOCK_SECONDS: String(SOURCE_LOCK.toSeconds()),
        METRIC_NAMESPACE: SYNC_METRIC_NAMESPACE,
        METRIC_NAME: LAST_COMPLETE_SYNC_METRIC_NAME,
      },
      logGroup: opsLogGroup(this, 'StepsLogs'),
    });
    this.stepsFn.addToRolePolicy(new PolicyStatement({
      actions: ['bedrock:ListIngestionJobs', 'bedrock:StartIngestionJob'], resources: [kbArn],
    }));
    // Only the lock and last complete sync items of the configured sources (D-70); the transaction of
    // the commit is authorised per action as PutItem and DeleteItem.
    this.stepsFn.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem'],
      resources: [controlTable.tableArn],
      conditions: {
        'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': sources.flatMap((s) => [`lock#${s.name}`, `source#${s.name}`]) },
        Null: { 'dynamodb:LeadingKeys': 'false' },
      },
    }));
    this.stepsFn.addToRolePolicy(new PolicyStatement({
      actions: ['cloudwatch:PutMetricData'], resources: ['*'],
      conditions: { StringEquals: { 'cloudwatch:namespace': SYNC_METRIC_NAMESPACE } },
    }));

    const run = JsonPath.stringAt('$$.Execution.Name');
    const step = (sid: string, payload: Record<string, unknown>, resultPath: string) => {
      const task = new LambdaInvoke(this, sid, {
        lambdaFunction: this.stepsFn, payloadResponseOnly: true, retryOnServiceExceptions: false,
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

    const finish = step('FinaliseIngestion', { action: 'finaliseIngestion', request: JsonPath.objectAt('$.request'), job: JsonPath.objectAt('$.job.Job') }, '$.finish');
    finish.addCatch(notifyFailure, toNotify).next(new Succeed(this, 'Done'));

    // The poll: no limit, the machine timeout is the bound (D18). A transient read error reads again;
    // any other read error is an unknown outcome: email, lock held.
    const waitJob = new Wait(this, 'WaitJob', { time: WaitTime.duration(SYNC_TIMING.pollInterval) });
    const status = '$.job.Job.Status';
    const jobEnded = new Choice(this, 'JobEnded?')
      .when(Condition.and(Condition.isPresent(status), Condition.or(...['COMPLETE', 'FAILED', 'STOPPED'].map((v) => Condition.stringEquals(status, v)))), finish)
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
    waitJob.next(getJob);

    // 1 job per Knowledge Base: Bedrock answers busy (ConflictException); wait 300 s (the AWS sample), no email.
    const waitCapacity = new Wait(this, 'WaitCapacity', { time: WaitTime.duration(SYNC_TIMING.capacityWait) });
    const startJob = step('StartOrResumeIngestion', { action: 'startOrResumeIngestion', source: JsonPath.stringAt('$.prepared.source') }, '$.start');
    startJob.addCatch(notifyFailure, toNotify);
    startJob.next(new Choice(this, 'Started?')
      .when(Condition.isPresent('$.start.jobId'), waitJob)
      .otherwise(waitCapacity));
    waitCapacity.next(startJob);

    const begin = step('PrepareIngestion', { action: 'prepareIngestion', request: JsonPath.objectAt('$.request') }, '$.prepared');
    begin.addCatch(notifyFailure, toNotify).next(startJob);

    this.stateMachine = new StateMachine(this, 'Machine', {
      stateMachineType: StateMachineType.STANDARD,
      definitionBody: DefinitionBody.fromChainable(begin),
      timeout: SYNC_TIMING.ingestTimeout, // a backstop only (D19)
      logs: { destination: opsLogGroup(this, 'Logs'), level: LogLevel.ERROR },
    });
    executionAlarms(this, this.stateMachine, topic, 'IngestSource');

    // The AWS sample's buffer: a standard SQS queue -> Lambda, with a DLQ after 5 receives.
    this.deadLetterQueue = new Queue(this, 'Dlq', { retentionPeriod: Duration.days(14), enforceSSL: true });
    this.queue = new Queue(this, 'Requests', {
      retentionPeriod: Duration.days(14), enforceSSL: true,
      visibilityTimeout: SYNC_TIMING.queueVisibility,
      deadLetterQueue: { queue: this.deadLetterQueue, maxReceiveCount: SYNC_TIMING.maxReceiveCount },
    });
    const consumer = new LambdaFunction(this, 'Consumer', {
      runtime: Runtime.PYTHON_3_14, code, handler: 'sync_consumer.handler.lambda_handler',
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
