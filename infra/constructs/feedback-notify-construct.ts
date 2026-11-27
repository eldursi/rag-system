// FeedbackNotifyConstruct (ticket 71, design B): a new thumbs-down on FeedbackTable becomes at most
// 1 email per batch to the ops topic `OpsAlerts`, with a hard daily cap. The /feedback route and the
// query Lambda do not change: the table's stream feeds a separate Lambda.
//
// Anti-spam layers: the event filter passes only NewImage.verdict = down (other events do not start
// the Lambda); the 300 s batching window (the documented maximum) makes 1 batch of a burst; the code
// skips a repeated down and keeps the daily cap (src/modules/serving/feedback-notify.ts).
import { Duration } from 'aws-cdk-lib';
import { FilterCriteria, FilterRule, Runtime, StartingPosition } from 'aws-cdk-lib/aws-lambda';
import { DynamoEventSource, SqsDlq } from 'aws-cdk-lib/aws-lambda-event-sources';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import type { ITable, Table } from 'aws-cdk-lib/aws-dynamodb';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';
import { DEFAULT_FEEDBACK_NOTIFY_DAILY_MAX } from '../../src/modules/serving/feedback-notify.js';
import { NOTIFY_CAP_KEY_PREFIX } from '../../src/adapters/dynamo/dynamo-notify-cap.js';

const ENTRY = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'adapters', 'notify', 'feedback-notify-entry.ts');

// The event source mapping settings (ticket 71). The window is the documented maximum, 300 s.
export const FEEDBACK_NOTIFY_MAPPING = {
  batchSize: 25,
  maxBatchingWindow: Duration.seconds(300),
  retryAttempts: 2,
} as const;
// The counter items' key prefix in the cost table (`DynamoNotifyCap`). The role may write no other key.
export const NOTIFY_CAP_LEADING_KEY = `${NOTIFY_CAP_KEY_PREFIX}*`;

export interface FeedbackNotifyConstructProps {
  // FeedbackTable. It must have a NEW_AND_OLD_IMAGES stream (the dedupe reads the old image).
  readonly feedbackTable: Table;
  // The cost table holds the daily counter item `notify-cap#<UTC date>` (see DynamoNotifyCap).
  readonly capTable: ITable;
  readonly opsTopic: ITopic;
  // Default DEFAULT_FEEDBACK_NOTIFY_DAILY_MAX (25, owner decision 2026-11-26). 0 turns the emails off.
  readonly dailyMax?: number;
}

export class FeedbackNotifyConstruct extends Construct {
  readonly fn: NodejsFunction;

  constructor(scope: Construct, id: string, props: FeedbackNotifyConstructProps) {
    super(scope, id);

    this.fn = new NodejsFunction(this, 'Fn', {
      runtime: Runtime.NODEJS_24_X,
      entry: ENTRY,
      handler: 'handler',
      timeout: Duration.seconds(30),
      memorySize: 256,
      bundling: { externalModules: [] }, // bundle the pinned SDK clients
      logGroup: opsLogGroup(this, 'Logs'),
      environment: {
        OPS_TOPIC_ARN: props.opsTopic.topicArn,
        CAP_TABLE_NAME: props.capTable.tableName,
        FEEDBACK_TABLE_NAME: props.feedbackTable.tableName,
        FEEDBACK_NOTIFY_DAILY_MAX: String(props.dailyMax ?? DEFAULT_FEEDBACK_NOTIFY_DAILY_MAX),
      },
    });

    // Publish to the ops topic only.
    props.opsTopic.grantPublish(this.fn);
    // UpdateItem on the counter items only: the role cannot touch `killswitch` or `count#<date>`.
    this.fn.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:UpdateItem'],
      resources: [props.capTable.tableArn],
      conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [NOTIFY_CAP_LEADING_KEY] } },
    }));

    // A batch that still fails after the retries goes here (metadata only: shard and sequence
    // numbers, no item data), so a poison batch cannot block the stream for 24 hours.
    const failures = new Queue(this, 'FailureQueue', {
      retentionPeriod: Duration.days(14),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });

    this.fn.addEventSource(new DynamoEventSource(props.feedbackTable, {
      startingPosition: StartingPosition.LATEST,
      ...FEEDBACK_NOTIFY_MAPPING,
      onFailure: new SqsDlq(failures),
      filters: [FilterCriteria.filter({ dynamodb: { NewImage: { verdict: { S: FilterRule.isEqual('down') } } } })],
    }));

    opsAlarm(this, 'ErrorsAlarm', {
      topic: props.opsTopic,
      metric: this.fn.metricErrors({ period: Duration.minutes(5) }),
      threshold: 1,
      alarmDescription: 'Feedback notifier Lambda failed - the owner may miss thumbs-down emails; the reports stay in FeedbackTable',
    });
  }
}
