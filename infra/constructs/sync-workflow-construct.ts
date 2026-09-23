// SyncWorkflowConstruct: the Standard Step Functions ingestion sync (docs/11 Part 2, ADR-0016
// amendment - Standard, not Express: ingestion-job polling can exceed Express's 5-minute cap).
//
// Owns sync orchestration for the S3 Vectors engine: run each configured exporter, start its
// data source's ingestion job (deterministic ClientToken from the execution name so a state
// retry can't start a duplicate job), poll to a terminal state, alert ops SNS on failure.
// When this workflow is active the exporters' own schedules are disabled and their in-Lambda
// StartIngestionJob trigger is turned off (TRIGGER_INGESTION=false) - one sync owner.
//
// Overlap (F4): overlap protection used to begin at StartIngestionJob, which is far too late -
// by then the exporter has already written S3 objects, exact rows and the manifest, so a manual
// run racing the nightly could let an OLDER export land last and overwrite newer evidence.
// Each branch now LEASES its source (`lock#<source>` on the control table). The exporter takes
// the lease as its first action, before any mutation, and the branch holds it through indexing,
// releasing it only after the watermark decision. A run that cannot take the lease exports
// nothing, alerts, and skips the branch.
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
import { LambdaInvoke, CallAwsService, SnsPublish, DynamoPutItem, DynamoDeleteItem, DynamoAttributeValue } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { TaskInput } from 'aws-cdk-lib/aws-stepfunctions';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { SfnStateMachine } from 'aws-cdk-lib/aws-events-targets';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';

// The workflow timeout doubles as the source-lease duration (F4). Deriving both from ONE constant
// is what makes lease expiry safe: no execution can outlive its own lease, and the exporter's
// Lambda timeout (10 minutes) is an order of magnitude shorter still - so a lapsed lease proves
// the writer is dead, never merely slow. Raising the timeout without raising the lease would
// reintroduce the window where an expired owner is still writing.
export const SYNC_MACHINE_TIMEOUT = Duration.hours(4);
export const SOURCE_LEASE_SECONDS = SYNC_MACHINE_TIMEOUT.toSeconds();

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
      timeout: SYNC_MACHINE_TIMEOUT, // overall guard - also bounds the poll loops, and sets the lease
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

    const syncFailed = new Fail(this, `SyncFailed-${n}`, { cause: `${n} ingestion did not complete` });

    // Release the source lease (F4) so a failed run does not lock the source out for the whole
    // lease window. Conditional on still owning it: if this execution already expired and another
    // run took over, taking ITS lease away would be the bug. A refused or failed delete is
    // therefore expected and simply falls through - lease expiry is the backstop.
    const releaseLock = (id: string): DynamoDeleteItem =>
      new DynamoDeleteItem(this, id, {
        table: freshnessTable,
        key: { pk: DynamoAttributeValue.fromString(`lock#${n}`) },
        conditionExpression: 'leaseOwner = :me',
        expressionAttributeValues: {
          ':me': DynamoAttributeValue.fromString(JsonPath.stringAt('$$.Execution.Name')),
        },
        resultPath: JsonPath.DISCARD,
      });

    const releaseOnFail = releaseLock(`ReleaseLockOnFailure-${n}`);
    releaseOnFail.addCatch(syncFailed, { resultPath: JsonPath.DISCARD });
    releaseOnFail.next(syncFailed);

    const notifyFail = new SnsPublish(this, `NotifyFailure-${n}`, {
      topic: this.opsTopic,
      subject: `RAG ingestion sync failed (${n})`,
      message: TaskInput.fromJsonPathAt('$'),
      resultPath: JsonPath.DISCARD,
    }).next(releaseOnFail);

    // A source already owned by a live execution is not a fault in THIS run - the other run owns
    // the writes. Skip the branch entirely (no export, no index, no watermark) and let the owner
    // finish. Deliberately no release here: we never held this lease.
    //
    // The exporter reports contention as DATA (`sourceLocked`) rather than raising, and this is a
    // Choice rather than an error Catch, because AWS documents that unhandled Lambda errors "were
    // historically reported only as Lambda.Unknown" - so matching a Python exception class name in
    // ErrorEquals is runtime-dependent. A field comparison is not.
    const notifyConflict = new SnsPublish(this, `NotifyConflict-${n}`, {
      topic: this.opsTopic,
      subject: `RAG ingestion skipped (${n}) - source already owned by a running sync`,
      message: TaskInput.fromJsonPathAt('$'),
      resultPath: JsonPath.DISCARD,
    });
    notifyConflict.next(onSuccess);

    const exportTask = new LambdaInvoke(this, `Export-${n}`, {
      lambdaFunction: branch.exportFn,
      payloadResponseOnly: true,
      // F4: the exporter leases the source before its first mutation, so it has to know which
      // execution it is acting for. The execution name is unique per run and is what the lease
      // records, so ownership can be checked again when the lease is released.
      payload: TaskInput.fromObject({
        owner: JsonPath.stringAt('$$.Execution.Name'),
        source: n,
      }),
      // Snapshot capture is returned by the exporter before it reads the source. Preserve it until
      // the matching ingestion job completes; do not substitute a completion timestamp.
      resultPath: `$.${n}Export`,
      // A deliberate departure from AWS's documented default, which retries all four Lambda
      // service exceptions. That advice assumes an idempotent function; this exporter is not one -
      // it writes S3 objects, exact-index rows and a manifest.
      //
      // The reason is NOT that three of those errors are safe and one is not. AWS states plainly
      // that when an invocation error occurs "your function may be invoked multiple times" and
      // its code "might have run completely, partially, or not at all"; SdkClientException
      // specifically covers failing to parse a response the service already sent, which means the
      // function ran. None of the four proves the invocation did not start.
      //
      // And a retry would not help even when it is safe: the lease no longer self-matches, so the
      // second invocation is refused, reports sourceLocked, and the branch is skipped - producing
      // no watermark for that source that night. With no slack in the freshness window, a silent
      // skip is worse than a loud failure. A failed night alerts and self-heals on the next run.
      // https://docs.aws.amazon.com/lambda/latest/dg/invocation-retries.html
      retryOnServiceExceptions: false,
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
      // Select the job WHOLE rather than dereferencing into it. A resultSelector path that does
      // not exist raises States.Runtime, which AWS documents as not retriable and not catchable
      // by States.ALL - it would kill the execution outright, past the lease release. Bedrock does
      // not guarantee `Statistics` on a job that has not started producing them, so reading it
      // here would make a normal early poll fatal. The Choice below guards for presence instead.
      resultSelector: { 'Job.$': '$.IngestionJob' },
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

    // One release for both watermark outcomes, reached only AFTER the branch has recorded or
    // deliberately withheld its source watermark - so the lease genuinely spans export through
    // indexing, and a run that lost ownership can never mark its source fresh.
    const release = releaseLock(`ReleaseLock-${n}`);
    // A failed release leaves the lease to expire on its own. That is a delay, not a correctness
    // problem, and failing here would starve the next branch of its own sync.
    release.addCatch(onSuccess, { resultPath: JsonPath.DISCARD });
    release.next(onSuccess);
    markFresh.next(release);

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
    notifyIncomplete.next(release);

    const exportVerdict = new Choice(this, `ExportComplete-${n}`)
      .when(Condition.booleanEquals(`$.${n}Export.exportComplete`, true), markFresh)
      .otherwise(notifyIncomplete);

    const failedDocs = `$.${n}Status.Job.Statistics.NumberOfDocumentsFailed`;
    const verdict = new Choice(this, `IngestionDone-${n}`)
      // COMPLETE alone is insufficient: a job with document failures cannot assert the snapshot is
      // fully indexed. The IsPresent guard is required, not decorative - AWS documents it as the
      // way to make a comparison evaluate only when the key exists. A COMPLETE job whose statistic
      // is missing therefore falls through to the failure rule below rather than being read as a
      // clean zero, which is what "fails closed" has to mean here.
      .when(
        Condition.and(
          Condition.stringEquals(`$.${n}Status.Job.Status`, 'COMPLETE'),
          Condition.isPresent(failedDocs),
          Condition.numberEquals(failedDocs, 0),
        ),
        exportVerdict,
      )
      .when(
        Condition.or(
          Condition.stringEquals(`$.${n}Status.Job.Status`, 'FAILED'),
          Condition.stringEquals(`$.${n}Status.Job.Status`, 'STOPPED'),
          Condition.stringEquals(`$.${n}Status.Job.Status`, 'COMPLETE'),
        ),
        notifyFail,
      )
      // Still running, or a status we do not recognise: keep polling. The 4h machine timeout bounds it.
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
    // A run that skipped a contended branch carries on to the NEXT source, whose job may collide
    // with the owning run's job on the same knowledge base. That conflict is transient and benign
    // - wait for the other job rather than failing an execution over a source this run does own.
    // This is waiting for the KB to free up, not attaching to someone else's job: the ClientToken
    // is still this execution's, so only a job this branch started can verify its snapshot.
    startJob.addRetry({
      maxAttempts: 5,
      interval: Duration.seconds(60),
      backoffRate: 2,
      errors: ['BedrockAgent.ConflictException'],
    });
    startJob.addCatch(notifyFail, { resultPath: '$.error' });

    // Only a run that actually owns the source may index it or touch its watermark. A contended
    // run reported `sourceLocked` and exported nothing, so it alerts and hands on to the next
    // branch without starting a job.
    const ownership = new Choice(this, `SourceOwned-${n}`)
      .when(Condition.booleanEquals(`$.${n}Export.sourceLocked`, true), notifyConflict)
      .otherwise(startJob);

    exportTask.next(ownership);
    startJob.next(wait);
    return exportTask;
  }
}
