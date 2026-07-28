// Shared ops-alarm helper (design Part 4: "alarms carried into CDK, not left to later"). Wires a
// CloudWatch alarm to the ops-alerts SNS topic - separate from the cost/Budgets topic so their
// subscriptions can differ. The topic ships with no subscriptions; the owner adds email/Slack.
import { Alarm, ComparisonOperator, TreatMissingData, type IMetric } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';

export interface OpsAlarmProps {
  readonly topic: ITopic;
  readonly metric: IMetric;
  readonly threshold: number;
  readonly evaluationPeriods?: number; // default 1
  readonly comparisonOperator?: ComparisonOperator; // default GREATER_THAN_OR_EQUAL_TO_THRESHOLD
  readonly alarmDescription: string;
  // Missing data is not-breaching by default: a quiet metric (zero errors/5xx) must not pin the
  // alarm in ALARM. Override for metrics where absence itself is bad.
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
