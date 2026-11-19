// Shared ops-alarm helper: alarms are carried in CDK, not added by hand later (D-76). Wires a
// CloudWatch alarm to the ops-alerts SNS topic - separate from the cost/Budgets topic so their
// subscriptions can differ. A production deployment REQUIRES `opsAlertEmail` (`deployment-config.ts`
// validates it and rejects placeholders), which `RagIngestionStack` turns into an email subscription
// - but AWS delivers nothing until the recipient CONFIRMS it, so a green deploy does not prove an
// alarm reaches anyone. The P6b drill in the runbook is what proves it.
import { Duration } from 'aws-cdk-lib';
import { Alarm, ComparisonOperator, TreatMissingData, type IMetric } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { StateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import type { Construct } from 'constructs';

export interface OpsAlarmProps {
  readonly topic: ITopic;
  readonly metric: IMetric;
  readonly threshold: number;
  readonly evaluationPeriods?: number; // default 1
  readonly comparisonOperator?: ComparisonOperator; // default GREATER_THAN_OR_EQUAL_TO_THRESHOLD
  readonly alarmDescription: string;
  // Missing data is not-breaching by default: a quiet metric (zero errors/5xx) must not pin the
  // alarm in ALARM.
  //
  // MUST be overridden with BREACHING for any alarm whose SUBJECT IS SILENCE - a heartbeat, a
  // liveness signal, anything published only on success. The default is the right one for the
  // error-count alarms that dominate this stack, and exactly the wrong one there: an alarm meant
  // to catch a silent failure would itself sit in OK through the silence. See the
  // SourceFreshnessAlarm in ingest-all-construct.ts, which is the reason this note exists.
  readonly treatMissingData?: TreatMissingData;
}

// Notifies on both breach AND recovery (addAlarmAction + addOkAction) so a resolved incident is
// visible in the same channel, not just the raising of it.
export function opsAlarm(scope: Construct, id: string, props: OpsAlarmProps): Alarm {
  const alarm = new Alarm(scope, id, {
    metric: props.metric,
    threshold: props.threshold,
    evaluationPeriods: props.evaluationPeriods ?? 1,
    comparisonOperator: props.comparisonOperator ?? ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    alarmDescription: props.alarmDescription,
    treatMissingData: props.treatMissingData ?? TreatMissingData.NOT_BREACHING,
  });
  const action = new SnsAction(props.topic);
  alarm.addAlarmAction(action);
  alarm.addOkAction(action);
  return alarm;
}

// The 3 execution alarms of 1 sync machine: `FailedExecutionsAlarm`, `TimedOutExecutionsAlarm`,
// `AbortedExecutionsAlarm`. `metricFailed()` is ExecutionsFailed ONLY. A machine timeout is not
// catchable in-machine and is its own metric, so without the 2nd alarm a stuck run would page nobody.
export function executionAlarms(scope: Construct, machine: StateMachine, topic: ITopic, name: string): void {
  const period = { period: Duration.hours(6) };
  const alarms = [
    { id: 'FailedExecutionsAlarm', metric: machine.metricFailed(period), what: 'a failed execution' },
    { id: 'TimedOutExecutionsAlarm', metric: machine.metricTimedOut(period), what: 'an execution that hit its timeout (not catchable in-machine)' },
    { id: 'AbortedExecutionsAlarm', metric: machine.metricAborted(period), what: 'an aborted execution (a manual stop leaves its source locks until they expire)' },
  ];
  for (const a of alarms) {
    opsAlarm(scope, a.id, { topic, metric: a.metric, threshold: 1, alarmDescription: `${name} state machine had ${a.what}` });
  }
}
