// SyncWorkflowConstruct: the Standard Step Functions ingestion sync (docs/11 Part 2, ADR-0016
// amendment — Standard, not Express: ingestion-job polling can exceed Express's 5-minute cap).
//
// Owns sync orchestration for the S3 Vectors engine: run each configured exporter, start its
// data source's ingestion job (deterministic ClientToken from the execution name so a state
// retry can't start a duplicate job), poll to a terminal state, alert ops SNS on failure.
// When this workflow is active the exporters' own schedules are disabled and their in-Lambda
// StartIngestionJob trigger is turned off (TRIGGER_INGESTION=false) — one sync owner.
//
// Overlap: the nightly cadence (24h) with a 4h workflow timeout cannot self-overlap; a manual
// run overlapping the nightly hits the API's ConflictException, which is CAUGHT and attaches to
// the already-running job (polls the data source's latest job instead) — visible, not swallowed.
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
import { LambdaInvoke, CallAwsService, SnsPublish } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { TaskInput } from 'aws-cdk-lib/aws-stepfunctions';
import { Topic, type ITopic } from 'aws-cdk-lib/aws-sns';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { SfnStateMachine } from 'aws-cdk-lib/aws-events-targets';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';

export interface SyncBranch {
  readonly name: string; // e.g. 'gitlab' — used in state names and result paths
  readonly exportFn: IFunction;
  readonly dataSourceId: string;
}

export interface SyncWorkflowConstructProps {
  readonly knowledgeBaseId: string;
  readonly branches: readonly SyncBranch[]; // only CONFIGURED exporters — empty is a caller bug
  readonly schedule?: Schedule;
  // The stack's shared ops-alerts topic (design Part 4). When omitted the construct creates its
  // own (kept for standalone/backward use) — the stack passes the shared one so the sync failure
  // alarm and the API/Lambda alarms all land in one place.
  readonly opsTopic?: ITopic;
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
    this.opsTopic = props.opsTopic ?? new Topic(this, 'OpsAlerts', { displayName: 'rag-ingestion-sync-alerts' });

    const kbArn = stack.formatArn({
      service: 'bedrock',
      resource: 'knowledge-base',
      resourceName: props.knowledgeBaseId,
    });

    // Branches run SEQUENTIALLY (parallel StartIngestionJobs on one KB just churn
    // ConflictExceptions; nightly latency is irrelevant). Built back-to-front.
    let tail: IChainable = new Succeed(this, 'SyncComplete');
    for (const branch of [...props.branches].reverse()) {
      tail = this.buildBranch(branch, kbArn, props.knowledgeBaseId, tail);
    }

    this.stateMachine = new StateMachine(this, 'SyncMachine', {
      stateMachineType: StateMachineType.STANDARD,
      definitionBody: DefinitionBody.fromChainable(tail),
      timeout: Duration.hours(4), // overall guard — also bounds the poll loops (no counter needed)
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

    // Nightly owner of ingestion (03:00 UTC — replaces the exporters' own schedules).
    new Rule(this, 'NightlySync', {
      schedule: props.schedule ?? Schedule.cron({ minute: '0', hour: '3' }),
      targets: [new SfnStateMachine(this.stateMachine)],
    });
  }

  // One branch: Export → StartIngestionJob (ClientToken = execution name + branch; on
  // ConflictException attach to the data source's latest job) → poll to terminal.
  private buildBranch(branch: SyncBranch, kbArn: string, kbId: string, onSuccess: IChainable): IChainable {
    const n = branch.name;

    const notifyFail = new SnsPublish(this, `NotifyFailure-${n}`, {
      topic: this.opsTopic,
      subject: `RAG ingestion sync failed (${n})`,
      message: TaskInput.fromJsonPathAt('$'),
    }).next(new Fail(this, `SyncFailed-${n}`, { cause: `${n} ingestion did not complete` }));

    const exportTask = new LambdaInvoke(this, `Export-${n}`, {
      lambdaFunction: branch.exportFn,
      resultPath: JsonPath.DISCARD, // the export summary goes to logs; the flow needs no payload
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
      resultSelector: { 'State.$': '$.IngestionJob.Status' },
      resultPath: `$.${n}Status`,
    });
    getJob.addCatch(notifyFail, { resultPath: '$.error' });
    const verdict = new Choice(this, `IngestionDone-${n}`)
      .when(Condition.stringEquals(`$.${n}Status.State`, 'COMPLETE'), onSuccess)
      .when(
        Condition.or(
          Condition.stringEquals(`$.${n}Status.State`, 'FAILED'),
          Condition.stringEquals(`$.${n}Status.State`, 'STOPPED'),
        ),
        notifyFail,
      )
      .otherwise(wait);
    wait.next(getJob);
    getJob.next(verdict);

    // ConflictException = a job is already running on this data source (manual overlap or a
    // self-heal race): ATTACH to it — list the latest job and poll that, don't fail the night.
    const attachLatest = new CallAwsService(this, `AttachLatestJob-${n}`, {
      service: 'bedrockagent',
      action: 'listIngestionJobs',
      iamAction: 'bedrock:ListIngestionJobs',
      iamResources: [kbArn],
      parameters: { KnowledgeBaseId: kbId, DataSourceId: branch.dataSourceId, MaxResults: 1 },
      resultSelector: { 'JobId.$': '$.IngestionJobSummaries[0].IngestionJobId' },
      resultPath: `$.${n}Job`,
    });
    attachLatest.addCatch(notifyFail, { resultPath: '$.error' });
    attachLatest.next(wait);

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
    startJob.addCatch(attachLatest, { errors: ['BedrockAgent.ConflictException'], resultPath: '$.conflict' });
    startJob.addCatch(notifyFail, { resultPath: '$.error' });

    exportTask.next(startJob);
    startJob.next(wait);
    return exportTask;
  }
}
