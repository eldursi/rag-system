// IngestAll: the second sync machine (D-133). ExportAll starts it with 1 entry per source. Per source, in configured order, it adds the
// ingest hold, starts the ingestion job, polls every 60 s until the job ends (no poll limit, D18),
// then commits or removes the hold. A failed source never stops the next one (D-98).
// Alert and hold (D-134): a timeout or server error on GetIngestionJob or StartIngestionJob does not
// prove the Bedrock job stopped, so that source sends 1 email and keeps its hold until the lock expires.
// GetIngestionJob first retries a timeout or a server error 4 times (D-136): it only reads.
// It also owns the 3 execution alarms and the freshness alarm per source (D-40), because it
// publishes the last complete sync heartbeat.
// Tests: tests/ingest-all-construct.test.ts, tests/architecture/sync-alarms.architecture.test.ts.
//
// Shape note: section 4.3 draws 1 Map over the sources. The shared builders take a fixed Lambda
// (`exporterCall`, `releaseLock`), so CDK grants the invoke and no ARN travels in the input (D2).
// A Map would need `FunctionName.$`. So this builds 1 chain of states per source, one after the
// other: the same order as `MaxConcurrency: 1`, with `-<source>` on every state id.
import { Stack } from 'aws-cdk-lib';
import { ComparisonOperator, Metric, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import {
  Choice, Condition, DefinitionBody, Fail, JsonPath, LogLevel, Pass, Result, StateMachine, StateMachineType,
  Succeed, Timeout, Wait, WaitTime, type IChainable, type INextable,
} from 'aws-cdk-lib/aws-stepfunctions';
import { CallAwsService } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { executionAlarms, opsAlarm } from './ops-alarm.js';
import { exporterCall, notify, releaseLock } from './sync-steps.js';
import {
  COMMIT_RETRY, FRESHNESS_ALARM_EVALUATION_PERIODS, FRESHNESS_ALARM_PERIOD, FRESHNESS_ALARM_WINDOW_HOURS,
  GET_JOB_RETRY, KB_BUSY_RETRY, METRIC_RETRY, START_JOB_THROTTLE_RETRY, SYNC_TIMING,
} from './sync-timing.js';

// The last complete sync heartbeat (D-40). The DynamoDB last complete sync is what /query reads, but a CloudWatch alarm
// cannot read an item, so `PublishLastCompleteSync-<s>` publishes this metric after the commit only, and the
// freshness alarm watches its SILENCE.
export const SYNC_METRIC_NAMESPACE = 'RagIngestion/Sync';
export const LAST_COMPLETE_SYNC_METRIC_NAME = 'LastCompleteSyncUpdated';

/** 1 configured source: its name, its exporter Lambda and its KB data source. */
export interface SyncBranch {
  readonly name: string; // e.g. 'gitlab' - used in state names and result paths
  readonly exportFn: IFunction;
  readonly dataSourceId: string;
}

export interface IngestAllConstructProps {
  readonly knowledgeBaseId: string;
  /** Only CONFIGURED exporters, in the order IngestAll runs them. */
  readonly branches: readonly SyncBranch[];
  readonly opsTopic: ITopic;
}

const KB_BUSY_ERRORS = KB_BUSY_RETRY.errors!;
const THROTTLED = ['BedrockAgent.ThrottlingException'];
const DISCARD = { resultPath: JsonPath.DISCARD };
const TO_NOTIFY = { resultPath: '$.error' };

export class IngestAllConstruct extends Construct {
  readonly stateMachine: StateMachine;

  constructor(scope: Construct, id: string, props: IngestAllConstructProps) {
    super(scope, id);
    if (props.branches.length === 0) throw new Error('IngestAllConstruct needs at least one configured exporter branch');
    const kbArn = Stack.of(this).formatArn({ service: 'bedrock', resource: 'knowledge-base', resourceName: props.knowledgeBaseId });

    // After the last source: collect the outcomes, then fail the execution if any source failed.
    const names = props.branches.map((b) => b.name);
    const outcomeAt = (i: number) => `$.results[${i}].outcome`;
    let tail: IChainable = new Pass(this, 'Collect', {
      parameters: { results: names.map((n) => ({ source: n, outcome: JsonPath.stringAt(`$.${n}Result.outcome`) })) },
    }).next(
      new Choice(this, 'AnyFailed?')
        .when(
          Condition.or(...names.map((_, i) => Condition.and(Condition.isPresent(outcomeAt(i)), Condition.stringEquals(outcomeAt(i), 'failed')))),
          new Fail(this, 'IngestAllFailed', { cause: 'At least one source failed - see NotifyFailure-<source>' }),
        )
        .otherwise(new Succeed(this, 'IngestAllSucceeded')),
    );
    props.branches.map((b, i) => [b, i] as const).reverse().forEach(([branch, i]) => {
      tail = this.sourceChain(branch, i, tail, props.knowledgeBaseId, kbArn, props.opsTopic);
    });

    // InputValid?: version 2, exactly 1 entry per configured source in order, each outcome known,
    // each usable entry with its export, and no ARN or dataSourceId in an entry (section 4.3).
    const entryValid = names.map((n, i) => {
      const e = `$.sources[${i}]`;
      return Condition.and(
        Condition.isPresent(`${e}.source`), Condition.stringEquals(`${e}.source`, n),
        Condition.isPresent(`${e}.outcome`),
        Condition.isNotPresent(`${e}.exporterArn`), Condition.isNotPresent(`${e}.dataSourceId`),
        Condition.or(
          ...['ok', 'incomplete'].map((o) => Condition.and(Condition.stringEquals(`${e}.outcome`, o), Condition.isPresent(`${e}.export.exportComplete`))),
          Condition.stringEquals(`${e}.outcome`, 'failed'),
          Condition.stringEquals(`${e}.outcome`, 'skipped'),
        ),
      );
    });
    const rejected = new Fail(this, 'InputRejected', { error: 'InputRejected', cause: 'The IngestAll input is not version 2 for the configured sources' });
    const notifyRejected = notify(this, 'NotifyInputRejected', { topic: props.opsTopic, subject: 'RAG sync: ingest input rejected', source: 'all' });
    notifyRejected.addCatch(rejected, DISCARD).next(rejected);
    const inputValid = new Choice(this, 'InputValid?')
      .when(
        Condition.and(
          Condition.isPresent('$.version'), Condition.numberEquals('$.version', 2),
          ...entryValid, Condition.isNotPresent(`$.sources[${names.length}]`),
        ),
        tail,
      )
      .otherwise(this.errorPass('InputInvalid', 'InputRejected').next(notifyRejected));

    this.stateMachine = new StateMachine(this, 'IngestAllMachine', {
      stateMachineType: StateMachineType.STANDARD,
      definitionBody: DefinitionBody.fromChainable(inputValid),
      timeout: SYNC_TIMING.ingestAllTimeout, // a backstop only (D19)
      logs: { destination: opsLogGroup(this, 'IngestAllLogs'), level: LogLevel.ERROR },
    });
    executionAlarms(this, this.stateMachine, props.opsTopic, 'IngestAll');

    // D-40: the alarm that catches what the execution metrics cannot. An incomplete export SUCCEEDS,
    // a skipped source SUCCEEDS, and a schedule that never fired has no execution at all; each
    // withholds the heartbeat. BREACHING is the load-bearing argument: the metric is published only
    // on success, so NOT_BREACHING would sit in OK through total silence. Before the first commit
    // the alarm is in ALARM, which is the correct reading: nothing shows yet that the index is fresh.
    for (const { name } of props.branches) {
      opsAlarm(this, `SourceFreshnessAlarm-${name}`, {
        topic: props.opsTopic,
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
          'the index stale once it passes indexWarnAfterHours (D-75). Covers a failed, timed-out, aborted, ' +
          'incomplete or repeatedly skipped sync AND a schedule that never fired.',
      });
    }
  }

  /** Sets `$.error.Error` for a path that reaches NotifyFailure from a Choice, not from a Catch. */
  private errorPass(id: string, error: string): Pass {
    return new Pass(this, id, { result: Result.fromObject({ Error: error }), resultPath: '$.error' });
  }

  /** The states of 1 source (section 4.3). Returns its first state; every end leads to `next`. */
  private sourceChain(branch: SyncBranch, i: number, next: IChainable, kbId: string, kbArn: string, topic: ITopic): IChainable {
    const { name: s, exportFn, dataSourceId } = branch;
    const owner = JsonPath.format('ingest#{}', JsonPath.stringAt('$$.Execution.Name'));
    const entry = `$.sources[${i}]`;
    const ended = (id: string, outcome: string) =>
      new Pass(this, `${id}-${s}`, { parameters: { source: s, outcome }, resultPath: `$.${s}Result` }).next(next);
    const failed = ended('Failed', 'failed');
    const skipped = ended('Skipped', 'skipped');
    const ingested = ended('Ingested', 'ingested');
    const incomplete = ended('IngestedIncomplete', 'incomplete');
    const notIngested = ended('NotIngested', 'notIngested');

    // Failure path: 1 email, then remove the hold if this run owns it (the email comes first).
    const releaseOnFailure = releaseLock(this, `ReleaseLockOnFailure-${s}`, { exportFn, source: s, owner });
    releaseOnFailure.addCatch(failed, DISCARD).next(failed);
    const notifyFailure = notify(this, `NotifyFailure-${s}`, { topic, subject: `RAG sync: ingest failed (${s})`, source: s });
    notifyFailure.addCatch(releaseOnFailure, DISCARD).next(releaseOnFailure);
    const unexpected = this.errorPass(`UnexpectedResult-${s}`, 'UnexpectedResult').next(notifyFailure);
    const jobFailed = this.errorPass(`JobFailed-${s}`, 'IngestionJobFailed').next(notifyFailure);

    // Alert and hold (D-134): the job may still run, so 1 email, no release; the lock TTL ends the hold.
    const notifyHold = notify(this, `NotifyHold-${s}`, {
      topic, subject: `RAG sync: ingest outcome unknown (${s}) - lock held until it expires`, source: s,
    });
    notifyHold.addCatch(failed, DISCARD).next(failed);

    const releaseThen = (id: string, to: IChainable): INextable & IChainable => {
      const release = releaseLock(this, `${id}-${s}`, { exportFn, source: s, owner });
      release.addCatch(notifyFailure, TO_NOTIFY);
      return release.next(to);
    };
    const releaseIncomplete = releaseThen('ReleaseLock', incomplete);
    const releaseKbBusy = releaseThen('ReleaseLockKbBusy', skipped);

    // The heartbeat (D-40), after the commit only.
    const publish = new CallAwsService(this, `PublishLastCompleteSync-${s}`, {
      service: 'cloudwatch', action: 'putMetricData', iamAction: 'cloudwatch:PutMetricData', iamResources: ['*'],
      parameters: {
        Namespace: SYNC_METRIC_NAMESPACE,
        MetricData: [{ MetricName: LAST_COMPLETE_SYNC_METRIC_NAME, Dimensions: [{ Name: 'Source', Value: s }], Value: 1, Unit: 'Count' }],
      },
      resultPath: JsonPath.DISCARD,
    });
    publish.addRetry(METRIC_RETRY);
    publish.addCatch(notifyFailure, TO_NOTIFY);
    publish.next(ingested);

    const commit = exporterCall(this, `CommitSource-${s}`, {
      exportFn,
      payload: { action: 'commit', owner, source: s, export: JsonPath.objectAt(`${entry}.export`), jobId: JsonPath.stringAt(`$.${s}Job.JobId`) },
      resultPath: JsonPath.DISCARD,
    });
    commit.addRetry(COMMIT_RETRY);
    commit.addCatch(notifyFailure, TO_NOTIFY);
    commit.next(publish);

    // D-27: only a complete export moves the last complete sync.
    const complete = `${entry}.export.exportComplete`;
    const exportWasComplete = new Choice(this, `ExportWasComplete?-${s}`)
      .when(Condition.and(Condition.isPresent(complete), Condition.booleanEquals(complete, true)), commit)
      .otherwise(releaseIncomplete);

    // The poll loop. No limit: the machine timeout is the only bound (D18).
    const status = `$.${s}Status.Job.Status`;
    const failedDocs = `$.${s}Status.Job.Statistics.NumberOfDocumentsFailed`;
    const wait = new Wait(this, `WaitIngestion-${s}`, { time: WaitTime.duration(SYNC_TIMING.pollInterval) });
    const verdict = new Choice(this, `IngestionDone?-${s}`)
      .when(Condition.isNotPresent(status), jobFailed)
      .when(
        Condition.and(
          Condition.isPresent(status), Condition.stringEquals(status, 'COMPLETE'),
          Condition.isPresent(failedDocs), Condition.numberEquals(failedDocs, 0),
        ),
        exportWasComplete,
      )
      .when(
        Condition.and(
          Condition.isPresent(status),
          Condition.or(...['FAILED', 'STOPPED', 'COMPLETE'].map((v) => Condition.stringEquals(status, v))),
        ),
        jobFailed,
      )
      .otherwise(wait); // still running
    const getJob = new CallAwsService(this, `GetIngestionJob-${s}`, {
      service: 'bedrockagent', action: 'getIngestionJob', iamAction: 'bedrock:GetIngestionJob', iamResources: [kbArn],
      parameters: { KnowledgeBaseId: kbId, DataSourceId: dataSourceId, IngestionJobId: JsonPath.stringAt(`$.${s}Job.JobId`) },
      // The job whole: a path into a field Bedrock has not set yet would be States.Runtime.
      resultSelector: { Job: JsonPath.objectAt('$.IngestionJob') },
      resultPath: `$.${s}Status`,
      taskTimeout: Timeout.duration(SYNC_TIMING.getJobTimeout),
    });
    getJob.addRetry(GET_JOB_RETRY);
    getJob.addCatch(wait, { errors: THROTTLED, ...DISCARD });
    getJob.addCatch(notifyHold, TO_NOTIFY);
    getJob.next(verdict);
    wait.next(getJob);

    const jobId = `$.${s}Job.JobId`;
    const jobStarted = new Choice(this, `JobStarted?-${s}`).when(Condition.isPresent(jobId), wait).otherwise(unexpected);
    const startJob = new CallAwsService(this, `StartIngestionJob-${s}`, {
      service: 'bedrockagent', action: 'startIngestionJob', iamAction: 'bedrock:StartIngestionJob', iamResources: [kbArn],
      parameters: {
        KnowledgeBaseId: kbId, DataSourceId: dataSourceId,
        // SHA-256 of owner and source: 64 characters, so a retry reuses the token and it is long enough [VERIFY live].
        'ClientToken.$': `States.Hash(States.Format('ingest#{}-${s}', $$.Execution.Name), 'SHA-256')`,
      },
      resultSelector: { JobId: JsonPath.stringAt('$.IngestionJob.IngestionJobId') },
      resultPath: `$.${s}Job`,
      taskTimeout: Timeout.duration(SYNC_TIMING.startJobTimeout),
    });
    startJob.addRetry(START_JOB_THROTTLE_RETRY);
    startJob.addRetry(KB_BUSY_RETRY);
    // A busy KB means another run is doing the work, as with a held lock: skip, no email.
    startJob.addCatch(releaseKbBusy, { errors: [...KB_BUSY_ERRORS], ...DISCARD });
    startJob.addCatch(notifyHold, TO_NOTIFY);
    startJob.next(jobStarted);

    const acquired = `$.${s}Lock.acquired`;
    const acquiredChoice = new Choice(this, `Acquired?-${s}`)
      .when(Condition.and(Condition.isPresent(acquired), Condition.booleanEquals(acquired, true)), startJob)
      .when(Condition.and(Condition.isPresent(acquired), Condition.booleanEquals(acquired, false)), skipped)
      .otherwise(unexpected);
    const addLock = exporterCall(this, `AddLock-${s}`, {
      exportFn, payload: { action: 'acquire', owner, source: s, plan: false }, resultPath: `$.${s}Lock`,
    });
    // A refused call never ran, so the hold is another run's: skip.
    addLock.addCatch(skipped, { errors: ['Lambda.TooManyRequestsException'], ...DISCARD });
    addLock.addCatch(notifyFailure, TO_NOTIFY);
    addLock.next(acquiredChoice);

    const outcome = `${entry}.outcome`;
    return new Choice(this, `Usable?-${s}`)
      .when(
        Condition.and(Condition.isPresent(outcome), Condition.or(Condition.stringEquals(outcome, 'ok'), Condition.stringEquals(outcome, 'incomplete'))),
        addLock,
      )
      .otherwise(notIngested);
  }
}
