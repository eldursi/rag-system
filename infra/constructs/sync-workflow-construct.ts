// SyncWorkflowConstruct: the Standard Step Functions ingestion sync (docs/11 Part 2, ADR-0016
// amendment - Standard, not Express: ingestion-job polling can exceed Express's 5-minute cap).
//
// Owns sync orchestration for the S3 Vectors engine: run each configured exporter, start its
// data source's ingestion job (deterministic ClientToken from the execution name so a state
// retry can't start a duplicate job), poll to a terminal state, alert ops SNS on failure.
// When this workflow is active the exporters' own schedules are disabled and their in-Lambda
// StartIngestionJob trigger is turned off (TRIGGER_INGESTION=false) - one sync owner.
//
// Overlap: the nightly cadence (24h) with a 4h workflow timeout cannot self-overlap. A manual
// run overlapping the nightly fails on ConflictException and alerts ops; it never attaches to a
// different execution's job, because that job cannot verify this run's source snapshot.
//
// Freshness (F3): a branch records its source watermark only when BOTH the ingestion job reached
// COMPLETE with zero document failures AND the exporter reported a COMPLETE export. An export
// that preserved an unreadable file indexes what it could read, alerts, and leaves the watermark
// alone, so unreadable content ages out instead of looking permanently fresh.
//
// [VERIFY at first live run]: the aws-sdk service integration parameter casing, the IAM
// authorization resources for the job APIs, ClientToken constraints, and the terminal status
// strings (docs/11 register item 9).
import { Duration, Stack } from 'aws-cdk-lib';
import {
  StateMachine,
  StateMachineType,
  DefinitionBody,
  LogLevel,
  Wait,
  WaitTime,
  Choice,
  Condition,
  Fail,
  Succeed,
  JsonPath,
  type IChainable,
} from 'aws-cdk-lib/aws-stepfunctions';
import { LambdaInvoke, CallAwsService, SnsPublish, DynamoPutItem, DynamoAttributeValue } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { TaskInput } from 'aws-cdk-lib/aws-stepfunctions';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { SfnStateMachine } from 'aws-cdk-lib/aws-events-targets';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';

export interface SyncBranch {
  readonly name: string; // e.g. 'gitlab' - used in state names and result paths
  readonly exportFn: IFunction;
  readonly dataSourceId: string;
}

export interface SyncWorkflowConstructProps {
  readonly knowledgeBaseId: string;
  readonly branches: readonly SyncBranch[]; // only CONFIGURED exporters - empty is a caller bug
  readonly schedule?: Schedule;
  // The stack's shared ops-alerts topic (design Part 4) - required so the sync failure alarm and
  // the API/Lambda alarms all land in one place. IngestionStack always passes its own OpsAlerts
  // topic (the only caller today).
  readonly opsTopic: ITopic;
  // Evidence-owned state: the branch writes its source snapshot ONLY after the same job it
  // started has completed without document failures. This table is read by QueryApi admission.
  readonly freshnessTable: ITable;
}

export class SyncWorkflowConstruct extends Construct {
  readonly stateMachine: StateMachine;
  readonly opsTopic: ITopic;

  constructor(scope: Construct, id: string, props: SyncWorkflowConstructProps) {
    super(scope, id);
    const stack = Stack.of(this);
    if (props.branches.length === 0) {
      throw new Error('SyncWorkflowConstruct needs at least one configured exporter branch');
    }

    // Ops alerts stay separate from the cost topic so subscriptions can differ (docs/11 Part 4).
    this.opsTopic = props.opsTopic;

    const kbArn = stack.formatArn({
      service: 'bedrock',
      resource: 'knowledge-base',
      resourceName: props.knowledgeBaseId,
    });

    // Branches run SEQUENTIALLY (parallel StartIngestionJobs on one KB just churn
    // ConflictExceptions; nightly latency is irrelevant). Built back-to-front.
    let tail: IChainable = new Succeed(this, 'SyncComplete');
    for (const branch of [...props.branches].reverse()) {
      tail = this.buildBranch(branch, kbArn, props.knowledgeBaseId, props.freshnessTable, tail);
    }

    this.stateMachine = new StateMachine(this, 'SyncMachine', {
      stateMachineType: StateMachineType.STANDARD,
      definitionBody: DefinitionBody.fromChainable(tail),
      timeout: Duration.hours(4), // overall guard - also bounds the poll loops (no counter needed)
      // Execution logging with bounded retention (design Part 3/4). ERROR level keeps the volume
      // (and cost) low while still capturing failed states for diagnosis.
      logs: { destination: opsLogGroup(this, 'SyncMachineLogs'), level: LogLevel.ERROR },
    });
    this.opsTopic.grantPublish(this.stateMachine);

    // Belt-and-suspenders on the in-machine SnsPublish: a failed EXECUTION (a state erroring past
    // the graceful notify path, an IAM/permissions fault) still raises ops via this alarm.
    opsAlarm(this, 'SyncFailedExecutionsAlarm', {
      topic: this.opsTopic,
      metric: this.stateMachine.metricFailed({ period: Duration.hours(6) }),
      threshold: 1,
      alarmDescription: 'Ingestion sync state machine had a failed execution',
    });

    // Nightly owner of ingestion (03:00 UTC - replaces the exporters' own schedules).
    new Rule(this, 'NightlySync', {
      schedule: props.schedule ?? Schedule.cron({ minute: '0', hour: '3' }),
      targets: [new SfnStateMachine(this.stateMachine)],
    });
  }

  // One branch: Export → StartIngestionJob (ClientToken = execution name + branch) → poll to
  // terminal → persist a verified watermark. A manual/nightly overlap FAILS rather than attaching
  // to an unrelated job: only this branch's own snapshot may establish freshness.
  private buildBranch(
    branch: SyncBranch,
    kbArn: string,
    kbId: string,
    freshnessTable: ITable,
    onSuccess: IChainable,
  ): IChainable {
    const n = branch.name;

    const notifyFail = new SnsPublish(this, `NotifyFailure-${n}`, {
      topic: this.opsTopic,
      subject: `RAG ingestion sync failed (${n})`,
      message: TaskInput.fromJsonPathAt('$'),
    }).next(new Fail(this, `SyncFailed-${n}`, { cause: `${n} ingestion did not complete` }));

    const exportTask = new LambdaInvoke(this, `Export-${n}`, {
      lambdaFunction: branch.exportFn,
      payloadResponseOnly: true,
      // Snapshot capture is returned by the exporter before it reads the source. Preserve it until
      // the matching ingestion job completes; do not substitute a completion timestamp.
      resultPath: `$.${n}Export`,
    });
    exportTask.addCatch(notifyFail, { resultPath: '$.error' });

    // Poll loop: Wait 60s → GetIngestionJob → Choice. The 4h machine timeout bounds the loop.
    const wait = new Wait(this, `WaitIngestion-${n}`, { time: WaitTime.duration(Duration.seconds(60)) });
    const getJob = new CallAwsService(this, `GetIngestionJob-${n}`, {
      service: 'bedrockagent',
      action: 'getIngestionJob',
      iamAction: 'bedrock:GetIngestionJob',
      iamResources: [kbArn],
      parameters: {
        KnowledgeBaseId: kbId,
        DataSourceId: branch.dataSourceId,
        IngestionJobId: JsonPath.stringAt(`$.${n}Job.JobId`),
      },
      resultSelector: {
        'State.$': '$.IngestionJob.Status',
        'DocumentsFailed.$': '$.IngestionJob.Statistics.NumberOfDocumentsFailed',
      },
      resultPath: `$.${n}Status`,
    });
    getJob.addCatch(notifyFail, { resultPath: '$.error' });
    const markFresh = DynamoPutItem.jsonPath(this, `MarkFresh-${n}`, {
      table: freshnessTable,
      item: {
        pk: DynamoAttributeValue.fromString(`source#${n}`),
        snapshotCapturedAt: DynamoAttributeValue.fromString(JsonPath.stringAt(`$.${n}Export.snapshotCapturedAt`)),
        indexedAt: DynamoAttributeValue.fromString(JsonPath.stringAt('$$.State.EnteredTime')),
        jobId: DynamoAttributeValue.fromString(JsonPath.stringAt(`$.${n}Job.JobId`)),
      },
      resultPath: JsonPath.DISCARD,
    });
    markFresh.addCatch(notifyFail, { resultPath: '$.error' });
    markFresh.next(onSuccess);

    // F3: a COMPLETE job with zero document failures proves Bedrock indexed what was in S3 - NOT
    // that S3 holds the whole source. When a listed file could not be read, the exporter preserves
    // its old object (H1) and reports exportComplete=false; re-indexing that retained body would
    // otherwise renew the watermark and keep stale evidence apparently fresh indefinitely.
    // So: index what we could read, alert, and withhold the watermark. This source then ages out
    // past the 28-hour limit and query admission closes on its own (D-26).
    const notifyIncomplete = new SnsPublish(this, `NotifyIncomplete-${n}`, {
      topic: this.opsTopic,
      subject: `RAG ingestion export incomplete (${n}) - freshness withheld`,
      message: TaskInput.fromJsonPathAt('$'),
      resultPath: JsonPath.DISCARD,
    });
    // Deliberately NOT a Fail: one source's unreadable file must not stop the other branches from
    // syncing and recording their own verified snapshots.
    notifyIncomplete.next(onSuccess);

    const exportVerdict = new Choice(this, `ExportComplete-${n}`)
      .when(Condition.booleanEquals(`$.${n}Export.exportComplete`, true), markFresh)
      .otherwise(notifyIncomplete);

    const verdict = new Choice(this, `IngestionDone-${n}`)
      // COMPLETE alone is insufficient: a job with document failures cannot assert the snapshot
      // is fully indexed. A missing statistic fails closed via the COMPLETE branch below.
      .when(
        Condition.and(
          Condition.stringEquals(`$.${n}Status.State`, 'COMPLETE'),
          Condition.numberEquals(`$.${n}Status.DocumentsFailed`, 0),
        ),
        exportVerdict,
      )
      .when(
        Condition.or(
          Condition.stringEquals(`$.${n}Status.State`, 'FAILED'),
          Condition.stringEquals(`$.${n}Status.State`, 'STOPPED'),
          Condition.stringEquals(`$.${n}Status.State`, 'COMPLETE'),
        ),
        notifyFail,
      )
      .otherwise(wait);
    wait.next(getJob);
    getJob.next(verdict);

    const startJob = new CallAwsService(this, `StartIngestionJob-${n}`, {
      service: 'bedrockagent',
      action: 'startIngestionJob',
      iamAction: 'bedrock:StartIngestionJob',
      iamResources: [kbArn],
      parameters: {
        KnowledgeBaseId: kbId,
        DataSourceId: branch.dataSourceId,
        // Deterministic per execution+branch: a Step Functions retry of this state reuses the
        // token, so it can never start a duplicate paid job ([VERIFY] token constraints live).
        ClientToken: JsonPath.format(`{}-${n}`, JsonPath.stringAt('$$.Execution.Name')),
      },
      resultSelector: { 'JobId.$': '$.IngestionJob.IngestionJobId' },
      resultPath: `$.${n}Job`,
    });
    startJob.addRetry({ maxAttempts: 2, interval: Duration.seconds(10), errors: ['BedrockAgent.ThrottlingException'] });
    startJob.addCatch(notifyFail, { resultPath: '$.error' });

    exportTask.next(startJob);
    startJob.next(wait);
    return exportTask;
  }
}
