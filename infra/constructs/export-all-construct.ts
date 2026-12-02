// ExportAll: the export sync machine (D-133, ADR-0022). 1 Map item per configured source (`exportSource`).
// Each usable export sends 1 ingestion request to IngestSource's SQS queue, for that source alone:
// no source waits for another. It is started by 1 EventBridge Scheduler schedule
// with its own role, DLQ and DLQ alarm, and has the 3 execution alarms. Tests: tests/architecture/sync-machines.architecture.test.ts,
// tests/architecture/sync-cadence.architecture.test.ts, tests/architecture/sync-alarms.architecture.test.ts.
import { Duration, Stack } from 'aws-cdk-lib';
import { PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { CfnSchedule } from 'aws-cdk-lib/aws-scheduler';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { LogLevel, Choice, Condition, DefinitionBody, Fail, JsonPath, Map, Pass, Result, StateMachine, Succeed } from 'aws-cdk-lib/aws-stepfunctions';
import type { IQueue } from 'aws-cdk-lib/aws-sqs';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { executionAlarms, opsAlarm } from './ops-alarm.js';
import { exportSource, notify } from './sync-steps.js';
import { SYNC_SCHEDULE_EXPRESSION, SYNC_TIMING } from './sync-timing.js';

export interface ExportAllProps {
  /** 1 entry per configured source. */
  readonly branches: readonly { readonly source: string; readonly exportFn: IFunction }[];
  readonly topic: ITopic;
  readonly requestQueue: IQueue;
}

export class ExportAll extends Construct {
  readonly stateMachine: StateMachine;

  constructor(scope: Construct, id: string, props: ExportAllProps) {
    super(scope, id);
    const { branches, topic, requestQueue } = props;

    // The sources and their exporters come from configuration, never from the input (D2).
    const sources = new Pass(this, 'Sources', {
      result: Result.fromArray(branches.map(({ source, exportFn }) => ({ name: source, functionArn: exportFn.functionArn }))),
      resultPath: '$.sources',
    });
    // 1 item per source, all at once: no source waits for another (ADR-0022).
    const exports = new Map(this, 'Exports', {
      itemsPath: '$.sources', maxConcurrency: 0,
      resultSelector: { outcomes: JsonPath.listAt('$[*].outcome') },
      resultPath: '$.result',
    }).itemProcessor(exportSource(this, { topic, requestQueue }));

    const exportAllFailed = new Fail(this, 'ExportAllFailed');
    // An item never fails by design; this catch covers what no item catch can (for example a result
    // over the state size limit). It releases NO lock: an item may already have handed its lock to
    // IngestSource. The lock expiry (SOURCE_LOCK) ends every hold, so this costs at most 1 sync window.
    const notifyAborted = notify(this, 'NotifyExportsAborted', { topic, subject: 'RAG sync: export aborted', source: 'all' });
    notifyAborted.addCatch(exportAllFailed, { resultPath: JsonPath.DISCARD }).next(exportAllFailed);
    exports.addCatch(notifyAborted, { resultPath: '$.error' });

    // The run fails when any source failed (that source already sent its email), for the alarm.
    const anyFailed = new Pass(this, 'AnyFailed', {
      parameters: { failed: JsonPath.arrayContains(JsonPath.listAt('$.result.outcomes'), 'failed') },
      resultPath: '$.check',
    });
    const verdict = new Choice(this, 'AnyFailed?')
      .when(Condition.and(Condition.isPresent('$.check.failed'), Condition.booleanEquals('$.check.failed', true)), exportAllFailed)
      .otherwise(new Succeed(this, 'ExportAllSucceeded'));

    this.stateMachine = new StateMachine(this, 'Machine', {
      definitionBody: DefinitionBody.fromChainable(sources.next(exports).next(anyFailed).next(verdict)),
      timeout: SYNC_TIMING.exportAllTimeout,
      logs: { destination: opsLogGroup(this, 'Logs'), level: LogLevel.ERROR },
    });
    // Each item calls its own exporter by ARN (`FunctionName.$`), so the grant names every exporter.
    this.stateMachine.addToRolePolicy(new PolicyStatement({
      actions: ['lambda:InvokeFunction'], resources: branches.map((b) => b.exportFn.functionArn),
    }));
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
