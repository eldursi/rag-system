// ExportAll: the export machine of Shape C (design 69 v5.3, section 4.2, slice 69c). 1 Parallel branch
// per source (`exportBranch`), then 1 `StartIngestAll` with the same execution name (D21).
// Slice 69e (D-133) adds what starts it: 1 EventBridge Scheduler schedule (D9) with its own role, DLQ
// and DLQ alarm, plus the 3 execution alarms. Tests: tests/fitness/sync-machines.fitness.test.ts,
// tests/fitness/sync-cadence.fitness.test.ts, tests/fitness/sync-alarms.fitness.test.ts.
import { Duration, Stack } from 'aws-cdk-lib';
import { PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { CfnSchedule } from 'aws-cdk-lib/aws-scheduler';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { LogLevel, Choice, Condition, DefinitionBody, Fail, JsonPath, Parallel, StateMachine, Succeed, TaskInput, type IStateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import { StepFunctionsStartExecution } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { executionAlarms, opsAlarm } from './ops-alarm.js';
import { notify, exportBranch, releaseLock } from './sync-steps.js';
import { SNS_RETRY, SYNC_SCHEDULE_EXPRESSION, SYNC_TIMING } from './sync-timing.js';

export interface ExportAllProps {
  /** 1 entry per source, in configured order (the IngestAll input keeps this order). */
  readonly branches: readonly { readonly source: string; readonly exportFn: IFunction }[];
  readonly topic: ITopic;
  readonly ingestAll: IStateMachine;
}

export class ExportAll extends Construct {
  readonly stateMachine: StateMachine;

  constructor(scope: Construct, id: string, props: ExportAllProps) {
    super(scope, id);
    const { branches, topic, ingestAll } = props;
    const owner = JsonPath.format('export#{}', JsonPath.stringAt('$$.Execution.Name'));

    const exportAllFailed = new Fail(this, 'ExportAllFailed');
    const exportAllSucceeded = new Succeed(this, 'ExportAllSucceeded');
    const anyExportFailed = new Choice(this, 'AnyExportFailed?')
      .when(Condition.or(...branches.map((_, i) => outcomeIs(i, 'failed'))), exportAllFailed)
      .otherwise(exportAllSucceeded);

    // StartIngestAll holds no lock, so no release is needed whatever it returns (section 4.2).
    const ingestNotStarted = new Fail(this, 'IngestAllNotStarted');
    const notifyNotStarted = notify(this, 'NotifyIngestNotStarted', {
      topic, subject: 'RAG sync: IngestAll did not start', source: 'all',
    });
    notifyNotStarted.addCatch(ingestNotStarted, { resultPath: JsonPath.DISCARD }).next(ingestNotStarted);
    const startIngestAll = new StepFunctionsStartExecution(this, 'StartIngestAll', {
      stateMachine: ingestAll,
      name: JsonPath.stringAt('$$.Execution.Name'),
      input: TaskInput.fromObject({ version: 2, sources: JsonPath.listAt('$.branches') }),
      associateWithParent: true,
      resultPath: JsonPath.DISCARD,
    });
    // States.TaskFailed also matches ExecutionAlreadyExists, so a 0-attempt retrier for it comes first
    // (D-132 item 2): the Catch below then takes it at once. [VERIFY] the error name live.
    startIngestAll.addRetry({ errors: ['StepFunctions.ExecutionAlreadyExistsException'], maxAttempts: 0 });
    startIngestAll.addRetry({ ...SNS_RETRY, errors: ['States.TaskFailed'] }); // same name and input: idempotent
    startIngestAll
      .addCatch(anyExportFailed, { errors: ['StepFunctions.ExecutionAlreadyExistsException'], resultPath: JsonPath.DISCARD })
      .addCatch(notifyNotStarted, { resultPath: '$.error' });

    const anyExportUsable = new Choice(this, 'AnyExportUsable?')
      .when(Condition.or(...branches.map((_, i) => outcomeIs(i, 'ok')), ...branches.map((_, i) => outcomeIs(i, 'incomplete'))), startIngestAll)
      .otherwise(anyExportFailed);
    startIngestAll.next(anyExportFailed);

    // A branch never fails by design; this catch covers what no branch catch can (for example a result
    // over the state size limit). Each release waits for a running batch call (section 3.4).
    const notifyAborted = notify(this, 'NotifyExportsAborted', { topic, subject: 'RAG sync: export aborted', source: 'all' });
    notifyAborted.addCatch(exportAllFailed, { resultPath: JsonPath.DISCARD }).next(exportAllFailed);
    const aborts = branches.map(({ source, exportFn }) => {
      const release = releaseLock(this, `ReleaseOnAbort-${source}`, { exportFn, source, owner });
      return release.addCatch(notifyAborted, { resultPath: '$.error' }); // a failed release still notifies
    });
    aborts.forEach((release, i) => release.next(aborts[i + 1] ?? notifyAborted));

    const exports = new Parallel(this, 'Exports', { resultPath: '$.branches' });
    for (const { source, exportFn } of branches) exports.branch(exportBranch(this, { source, exportFn, topic }));
    exports.addCatch(aborts[0]!, { resultPath: '$.error' });

    this.stateMachine = new StateMachine(this, 'Machine', {
      definitionBody: DefinitionBody.fromChainable(exports.next(anyExportUsable)),
      timeout: SYNC_TIMING.exportAllTimeout,
      logs: { destination: opsLogGroup(this, 'Logs'), level: LogLevel.ERROR },
    });
    executionAlarms(this, this.stateMachine, topic, 'ExportAll');

    // D9: 1 EventBridge Scheduler schedule, UTC, flexible window off, 2 retries inside 1 h, then the
    // DLQ. Scheduler sends to the DLQ with the schedule's execution role, so the role may send there.
    // If Scheduler cannot start the machine, no execution exists to fail: the DLQ alarm is the only signal.
    const dlq = new Queue(this, 'ScheduleDlq', { retentionPeriod: Duration.days(14) });
    const role = new Role(this, 'ScheduleRole', {
      // Confused-deputy guard: only schedules of this account may assume the role.
      assumedBy: new ServicePrincipal('scheduler.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': Stack.of(this).account } },
      }),
    });
    role.addToPolicy(new PolicyStatement({ actions: ['states:StartExecution'], resources: [this.stateMachine.stateMachineArn] }));
    role.addToPolicy(new PolicyStatement({ actions: ['sqs:SendMessage'], resources: [dlq.queueArn] }));
    const schedule = new CfnSchedule(this, 'Schedule', {
      scheduleExpression: SYNC_SCHEDULE_EXPRESSION,
      scheduleExpressionTimezone: 'UTC',
      flexibleTimeWindow: { mode: 'OFF' },
      target: {
        arn: this.stateMachine.stateMachineArn,
        roleArn: role.roleArn,
        input: '{}', // ExportAll reads only the context object (section 5.1)
        retryPolicy: { maximumRetryAttempts: 2, maximumEventAgeInSeconds: Duration.hours(1).toSeconds() },
        deadLetterConfig: { arn: dlq.queueArn },
      },
    });
    schedule.node.addDependency(role); // the role's policy exists before the first run
    opsAlarm(this, 'ScheduleDlqAlarm', {
      topic,
      metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }),
      threshold: 1,
      alarmDescription: 'EventBridge Scheduler could not start ExportAll - events in the sync schedule DLQ',
    });
  }
}

const outcomeIs = (index: number, outcome: string) => {
  const path = `$.branches[${index}].outcome`;
  return Condition.and(Condition.isPresent(path), Condition.stringEquals(path, outcome));
};
