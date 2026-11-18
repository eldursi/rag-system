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
// One writer (D-70, ticket 49): this workflow writes no DynamoDB item. The shared ingestion
// engine, inside each exporter Lambda, is the only writer of the source record (`lock#` lease and
// `source#` watermark, contracts/source-record.contract.json). The branch invokes the same Lambda
// with `action: commit` (watermark + lease release in one transaction, only while still owner) or
// `action: release` (every other path).
//
// Freshness (F3): a branch records its source watermark only when BOTH the ingestion job reached
// COMPLETE with zero document failures AND the exporter reported a COMPLETE export. An export
// that preserved an unreadable file indexes what it could read, alerts, and leaves the watermark
// alone, so unreadable content ages out instead of looking permanently fresh.
//
// Alarms (F5): the 28-hour fail-closed freshness rule has NO operator escape hatch, so alarms are
// the only backstop - and three of them could not fire. `metricFailed()` is ExecutionsFailed alone,
// which misses the 4h machine timeout (a top-level Step Functions timeout is not catchable by
// in-machine catchers, so it raises no SnsPublish either) and misses aborts; both now have their
// own alarm. Worse, an INCOMPLETE export SUCCEEDS by design (notifyIncomplete -> release ->
// Succeed), so no execution metric moves during exactly the outcome that withholds the watermark.
// The branch therefore publishes a watermark HEARTBEAT metric on the verified-fresh path, and the
// alarm watches its silence (SUM < 1 over 26h, treatMissingData BREACHING) - one alarm covering
// failure, timeout, abort, incomplete export and "the nightly rule never fired". The rule's target
// also gets a DLQ + retry policy + an alarm on the DLQ, because a target EventBridge cannot invoke
// produces no execution at all and therefore no state-machine metric of any kind.
//
// [VERIFY at first live run]: the aws-sdk service integration parameter casing, the IAM
// authorization resources for the job APIs, ClientToken constraints, and the terminal status
// strings (docs/11 register item 9). Add to that list the `cloudwatch:putMetricData` aws-sdk
// integration's parameter shape (PascalCase MetricData) - synth-verified only.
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
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { SfnStateMachine } from 'aws-cdk-lib/aws-events-targets';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { Metric, ComparisonOperator, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';

// The workflow timeout doubles as the source-lease duration (F4). Deriving both from ONE constant
// is what makes lease expiry safe: no execution can outlive its own lease, and the exporter's
// Lambda timeout (10 minutes) is an order of magnitude shorter still - so a lapsed lease proves
// the writer is dead, never merely slow. Raising the timeout without raising the lease would
// reintroduce the window where an expired owner is still writing.
export const SYNC_MACHINE_TIMEOUT = Duration.hours(4);

// TWO runs a day, not one, and the second is what stops a single bad night closing the service.
//
// Answering is admitted only while a source's watermark is under 28 hours old ([[D-27]]), and that
// age is measured from the EXPORTER'S CAPTURE time, not from when the job finished. With one run
// at 03:00 the arithmetic was: Monday's capture closes the gate at 07:00 on Tuesday, and Tuesday's
// 03:00 run is the only chance to refresh it. So a single failed sync closed answering four hours
// later - the same working morning, before anyone was reasonably going to fix it.
//
// A second run twelve hours later changes the failure from "one bad night" to "two consecutive bad
// runs": Monday 15:00 capture -> Tuesday 03:00 fails -> Tuesday 15:00 recovers, and the gate never
// closes. Two consecutive failures still close it, which is correct - at that point the ingestion
// path is genuinely broken and serving stale evidence would be the worse answer.
//
// The gap MUST exceed SYNC_MACHINE_TIMEOUT. Each run leases its sources for the machine's whole
// timeout, so two runs closer together than that would have the second exporting nothing and
// alerting, every day, by design. 12 hours against a 4-hour timeout leaves a wide margin; the
// fitness test pins the relationship rather than the numbers.
export const SYNC_SCHEDULE_HOURS_UTC = [3, 15] as const;
export const SOURCE_LEASE_SECONDS = SYNC_MACHINE_TIMEOUT.toSeconds();

// The watermark heartbeat (F5). The DynamoDB watermark item is what query admission reads, but a
// CloudWatch alarm cannot read a DynamoDB item - so the branch publishes this metric on the
// commit success path, and the alarm watches the metric's SILENCE instead. Published ONLY there,
// it is absent for every cause that withholds a watermark: a failed run, a 4-hour machine timeout,
// an abort, an incomplete export (which SUCCEEDS - see notifyIncomplete), and "EventBridge never
// fired the rule at all", which no state-machine metric can ever see.
export const SYNC_METRIC_NAMESPACE = 'RagIngestion/Sync';
export const WATERMARK_METRIC_NAME = 'SourceWatermarkUpdated';

// How long a source may go without a verified watermark before ops is paged.
//
// DERIVED from the cadence, not written down, because it was written down once and went stale the
// moment the cadence changed. The original constant was 26h, justified as "longer than the
// 24-hour nightly cadence plus a full 4-hour machine timeout". Moving to two runs a day
// (SYNC_SCHEDULE_HOURS_UTC) left that premise false: 26h of silence now means TWO missed runs, by
// which point the 28-hour gate is about to close anyway, so the page would arrive with about two
// hours of warning instead of half a day.
//
// The bound that matters is the longest silence a HEALTHY system can produce. A run publishes on
// success, so the gap between two publishes is worst when a fast run is followed by a slow one:
// the schedule gap plus one full machine timeout. Alarming at exactly that would page on a slow
// but correct night, so there is a margin on top - and the whole thing still has to land inside
// the 28-hour fail-closed cut-off ([[D-26]]), because a page after admission has already closed
// is not a warning, it is a notification. The fitness test pins both bounds.
//
// Expressed as 2-hour periods rather than one long one because CloudWatch caps an alarm's total
// evaluation range at 7 days AND at ONE day when the period is under an hour; a 2-hour period is
// over that hour line, so only the 7-day cap applies. (PutMetricAlarm reference, `Period`.)
const FRESHNESS_ALARM_PERIOD = Duration.hours(2);
const FRESHNESS_ALARM_MARGIN = Duration.hours(2);

// Smallest wait between scheduled runs, wrapping midnight.
function smallestScheduleGapHours(hours: readonly number[]): number {
  const sorted = [...hours].sort((a, b) => a - b);
  return Math.min(
    ...sorted.map((h, i) => (i === sorted.length - 1 ? sorted[0]! + 24 - h : sorted[i + 1]! - h)),
  );
}

/** The longest silence a healthy system can produce: one schedule gap plus one full run. */
export const MAX_HEALTHY_WATERMARK_SILENCE_HOURS =
  smallestScheduleGapHours(SYNC_SCHEDULE_HOURS_UTC) + SYNC_MACHINE_TIMEOUT.toHours();

const FRESHNESS_ALARM_EVALUATION_PERIODS = Math.ceil(
  (MAX_HEALTHY_WATERMARK_SILENCE_HOURS + FRESHNESS_ALARM_MARGIN.toHours()) /
    FRESHNESS_ALARM_PERIOD.toHours(),
);

/** When ops is actually paged, in hours - exported so the fitness test can bound it. */
export const FRESHNESS_ALARM_WINDOW_HOURS =
  FRESHNESS_ALARM_EVALUATION_PERIODS * FRESHNESS_ALARM_PERIOD.toHours();

export interface SyncBranch {
  readonly name: string; // e.g. 'gitlab' - used in state names and result paths
  readonly exportFn: IFunction;
  readonly dataSourceId: string;
}

export interface SyncWorkflowConstructProps {
  readonly knowledgeBaseId: string;
  readonly branches: readonly SyncBranch[]; // only CONFIGURED exporters - empty is a caller bug
  // UTC hours to run at. Hours rather than a Schedule because the INVARIANT is about the gap
  // between runs relative to SYNC_MACHINE_TIMEOUT, and a cron expression cannot be checked for
  // that. Defaults to SYNC_SCHEDULE_HOURS_UTC.
  readonly scheduleHoursUtc?: readonly number[];
  // The stack's shared ops-alerts topic (design Part 4) - required so the sync failure alarm and
  // the API/Lambda alarms all land in one place. IngestionStack always passes its own OpsAlerts
  // topic (the only caller today).
  readonly opsTopic: ITopic;
  // No control table here (D-70): the branch's source record (lease and watermark) is written only
  // by the engine inside each exporter Lambda, which the workflow invokes to commit or release.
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
      tail = this.buildBranch(branch, kbArn, props.knowledgeBaseId, tail);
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
    //
    // metricFailed() is ExecutionsFailed and NOTHING ELSE. ExecutionsTimedOut and ExecutionsAborted
    // are separate Step Functions metrics, and the first of those is the one that matters most
    // here: a top-level state-machine timeout is NOT surfaced to in-machine catchers, so the
    // SYNC_MACHINE_TIMEOUT hang - the exact failure the 4-hour bound exists to stop - would raise
    // no SnsPublish, leave ExecutionsFailed at zero, and alert nobody at all.
    const executionAlarms: readonly { readonly id: string; readonly metric: Metric; readonly what: string }[] = [
      { id: 'SyncFailedExecutionsAlarm', metric: this.stateMachine.metricFailed({ period: Duration.hours(6) }), what: 'a failed execution' },
      { id: 'SyncTimedOutExecutionsAlarm', metric: this.stateMachine.metricTimedOut({ period: Duration.hours(6) }), what: `an execution that hit the ${SYNC_MACHINE_TIMEOUT.toHours()}h timeout (not catchable in-machine)` },
      { id: 'SyncAbortedExecutionsAlarm', metric: this.stateMachine.metricAborted({ period: Duration.hours(6) }), what: 'an aborted execution (a manual stop leaves the source lease and watermark behind)' },
    ];
    for (const a of executionAlarms) {
      opsAlarm(this, a.id, {
        topic: this.opsTopic,
        metric: a.metric,
        threshold: 1,
        alarmDescription: `Ingestion sync state machine had ${a.what}`,
      });
    }

    // F5: the alarm that catches the silent failure the execution metrics structurally cannot.
    // An incomplete export SUCCEEDS (notifyIncomplete -> release -> onSuccess -> Succeed), so
    // ExecutionsFailed stays at zero through exactly the outcome that withholds the watermark and
    // closes answering 28 hours later. Watching the heartbeat's ABSENCE covers that, plus timeout,
    // abort, and a nightly rule that never fired.
    //
    // treatMissingData is the load-bearing argument: opsAlarm defaults it to NOT_BREACHING, which
    // for a metric that is only ever published on success would mean the alarm sits in OK through
    // total silence - a silent alarm for a silent failure. BREACHING inverts that, at the price of
    // a deliberate ALARM on a fresh stack until the first sync completes. That is the correct
    // reading: before the first successful sync there IS no fresh evidence.
    for (const branch of props.branches) {
      opsAlarm(this, `SourceFreshnessAlarm-${branch.name}`, {
        topic: this.opsTopic,
        metric: new Metric({
          namespace: SYNC_METRIC_NAMESPACE,
          metricName: WATERMARK_METRIC_NAME,
          dimensionsMap: { Source: branch.name },
          statistic: 'Sum',
          period: FRESHNESS_ALARM_PERIOD,
        }),
        threshold: 1,
        comparisonOperator: ComparisonOperator.LESS_THAN_THRESHOLD,
        evaluationPeriods: FRESHNESS_ALARM_EVALUATION_PERIODS,
        treatMissingData: TreatMissingData.BREACHING,
        alarmDescription:
          `No verified ${branch.name} watermark for ~${FRESHNESS_ALARM_WINDOW_HOURS}h - /query answering closes at 28h (D-26). ` +
          'Covers a failed, timed-out, aborted or incomplete sync AND a nightly rule that never fired.',
      });
    }

    // If EventBridge cannot start the machine, NOTHING above fires: there is no execution to fail,
    // time out or abort. AWS documents that for errors from missing permissions, a target that no
    // longer exists, or a target that cannot be found, there are NO retry attempts - the event goes
    // straight to the target DLQ. That is the likeliest first-deploy failure mode, so the DLQ is
    // the only signal, and a DLQ nobody alarms on is worth nothing.
    // https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-rule-dlq.html
    const targetDlq = new Queue(this, 'SyncTargetDlq', { retentionPeriod: Duration.days(14) });

    // Sole owner of ingestion (replaces the exporters' own schedules). One rule per scheduled
    // hour - see SYNC_SCHEDULE_HOURS_UTC for why there is more than one.
    const hours = props.scheduleHoursUtc ?? SYNC_SCHEDULE_HOURS_UTC;
    for (const hour of hours) {
      new Rule(this, `SyncSchedule${String(hour).padStart(2, '0')}`, {
        schedule: Schedule.cron({ minute: '0', hour: String(hour) }),
        targets: [
          new SfnStateMachine(this.stateMachine, {
            // CDK attaches the `events.amazonaws.com` / `sqs:SendMessage` resource policy to this
            // queue for us (same account+region); AWS only does that automatically for the CONSOLE,
            // not for the PutTargets API path CloudFormation uses.
            deadLetterQueue: targetDlq,
            // Retries only help the transient class (throttling, internal error); the no-retry class
            // above bypasses them entirely. Two attempts inside an hour, then the DLQ - a missed
            // night is also caught by the freshness alarm, so there is no value in retrying for the
            // AWS default 24 hours and confusing the next night's run.
            retryAttempts: 2,
            maxEventAge: Duration.hours(1),
          }),
        ],
      });
    }

    opsAlarm(this, 'SyncTargetDlqAlarm', {
      topic: this.opsTopic,
      metric: targetDlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }),
      threshold: 1,
      alarmDescription: 'EventBridge could not start the nightly ingestion sync - events in the sync target DLQ',
    });
  }

  // One branch: Export → StartIngestionJob (ClientToken = execution name + branch) → poll to
  // terminal → persist a verified watermark. A manual/nightly overlap FAILS rather than attaching
  // to an unrelated job: only this branch's own snapshot may establish freshness.
  private buildBranch(
    branch: SyncBranch,
    kbArn: string,
    kbId: string,
    onSuccess: IChainable,
  ): IChainable {
    const n = branch.name;

    const syncFailed = new Fail(this, `SyncFailed-${n}`, { cause: `${n} ingestion did not complete` });

    // Release the source lease (F4) so a failed run does not lock the source out for the whole
    // lease window. D-70 (ticket 49): the ENGINE releases it - this invokes the exporter Lambda
    // with `action: release` - because the engine is the only writer of the source record. The
    // engine deletes the lease only if this execution still owns it: if this execution already
    // expired and another run took over, taking ITS lease away would be the bug. A failed release
    // simply falls through - lease expiry is the backstop. Release is idempotent, so the default
    // Lambda service-exception retries are safe.
    const releaseLock = (id: string): LambdaInvoke =>
      new LambdaInvoke(this, id, {
        lambdaFunction: branch.exportFn,
        payloadResponseOnly: true,
        payload: TaskInput.fromObject({ action: 'release', owner: JsonPath.stringAt('$$.Execution.Name') }),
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
    // D-70 (ticket 49): the engine commit. The exporter Lambda, invoked with `action: commit`,
    // writes the source watermark (`source#<n>`, with `partial`) and deletes the lease in ONE
    // DynamoDB transaction, conditional on this execution still owning the lease. The workflow
    // writes no DynamoDB item itself; the item shape is contracts/source-record.contract.json.
    // A refused commit (lease lost, so nothing written) raises, and the catch alerts and fails.
    // The commit is idempotent (a retry finds its own job id on the watermark), so the default
    // Lambda service-exception retries are safe here, unlike on the export task.
    const commit = new LambdaInvoke(this, `CommitSource-${n}`, {
      lambdaFunction: branch.exportFn,
      payloadResponseOnly: true,
      payload: TaskInput.fromObject({
        action: 'commit',
        owner: JsonPath.stringAt('$$.Execution.Name'),
        export: JsonPath.objectAt(`$.${n}Export`),
        jobId: JsonPath.stringAt(`$.${n}Job.JobId`),
      }),
      resultPath: `$.${n}Commit`,
    });
    commit.addCatch(notifyFail, { resultPath: '$.error' });

    // F5: the watermark heartbeat. A CloudWatch alarm cannot read the DynamoDB watermark item, so
    // this metric is what makes the watermark observable to an alarm at all. It sits on the
    // VERIFIED-FRESH path only - the same Choice branch that leads to the commit - so it is absent
    // for every outcome that withholds a watermark: a failed run, the 4h machine timeout, an abort,
    // an incomplete export (which SUCCEEDS), and a nightly rule that never fired.
    //
    // Deliberately AFTER the commit. A heartbeat means the durable source watermark exists; if it
    // preceded the commit, a DynamoDB failure could leave query admission stale while the successful
    // metric held the freshness alarm in OK for 26 hours. The reverse failure is safe: a watermark
    // without a heartbeat remains answerable, but the failed metric publication is alerted now and
    // its absence pages again at the freshness threshold. The commit already released the lease,
    // so the failure path's release after a failed publish finds nothing it owns, by design.
    const publishWatermark = new CallAwsService(this, `PublishWatermark-${n}`, {
      service: 'cloudwatch',
      action: 'putMetricData',
      // PutMetricData has no resource-level permissions, so '*' is the only grantable scope; the
      // default iamAction would be the lowercased API name, which is not a valid IAM action.
      iamAction: 'cloudwatch:PutMetricData',
      iamResources: ['*'],
      parameters: {
        Namespace: SYNC_METRIC_NAMESPACE,
        MetricData: [
          {
            MetricName: WATERMARK_METRIC_NAME,
            Dimensions: [{ Name: 'Source', Value: n }],
            Value: 1,
            Unit: 'Count',
          },
        ],
      },
      resultPath: JsonPath.DISCARD,
    });
    // A duplicate datapoint is harmless (the alarm only asks whether the SUM is at least 1), so a
    // retry here is safe and keeps a transient CloudWatch throttle from costing a whole night's
    // watermark. Exhausting it alerts and fails loudly - same as a failed commit.
    publishWatermark.addRetry({ maxAttempts: 3, interval: Duration.seconds(5), backoffRate: 2 });
    publishWatermark.addCatch(notifyFail, { resultPath: '$.error' });

    // The release for the withheld-watermark outcome, reached only AFTER the branch has decided
    // not to record its watermark - so the lease genuinely spans export through indexing. The
    // recorded outcome needs no release: the commit deleted the lease in the same transaction,
    // so a run that lost ownership can never mark its source fresh.
    const release = releaseLock(`ReleaseLock-${n}`);
    // A failed release leaves the lease to expire on its own. That is a delay, not a correctness
    // problem, and failing here would starve the next branch of its own sync.
    release.addCatch(onSuccess, { resultPath: JsonPath.DISCARD });
    release.next(onSuccess);
    commit.next(publishWatermark);
    publishWatermark.next(onSuccess);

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
      // The verified-fresh path: durable watermark, then its observable heartbeat, then release.
      .when(Condition.booleanEquals(`$.${n}Export.exportComplete`, true), commit)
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
