// CostControlConstruct: the money backstop (ticket #14, ADR-0007 layer 3). A daily AWS Budgets
// alarm publishes to an SNS topic; a circuit-breaker Lambda engages the kill-switch (a DynamoDB
// item in the cost table). The real-time query-count cap + kill-switch CHECK already live in the
// DynamoCostGuard adapter - this construct adds the automated trip.
//
// No per-team logic anywhere (ADR-0005): one org-wide budget, one kill-switch.
import { Duration, Stack } from 'aws-cdk-lib';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { CfnBudget } from 'aws-cdk-lib/aws-budgets';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { LambdaSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { PolicyStatement, Effect, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { FilterPattern, MetricFilter } from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { COST_TAG_FILTER, KILL_SWITCH_ENGAGED_LOG_EVENT } from '../config.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';

const ENTRY = join(dirname(fileURLToPath(import.meta.url)), '..', 'lambdas', 'circuit-breaker', 'index.ts');

export interface CostControlConstructProps {
  readonly costTable: ITable;
  readonly partitionKeyName?: string; // default 'pk' (matches DynamoCostGuard)
  readonly killSwitchKey?: string; // default 'killswitch'
  // Daily cost ceiling (USD). ADR-0007 sets ~£40/day (≈2× expected) - default 50 USD; tune after
  // the bake-off bill is known. Breaching it trips the kill-switch.
  readonly dailyBudgetUsd?: number;
  // Ops-alerts topic (design Part 4), SEPARATE from the internal Budgets topic. When provided, a
  // circuit-breaker-errors alarm publishes here: if the breaker Lambda is erroring, the money
  // backstop may not be tripping when it should. Omitted by the legacy RagStack.
  readonly opsTopic?: ITopic;
  // Budget cost filter in AWS Budgets tag grammar (`user:<TagKey>$<TagValue>`). Defaults to this
  // project's cost-allocation tag so the budget measures ONLY this project's spend. Pass a
  // different value only if the tag scheme changes; passing undefined is NOT supported, because an
  // unfiltered budget silently re-couples this kill-switch to every other project in the account.
  readonly costTagFilter?: string;
}

export class CostControlConstruct extends Construct {
  constructor(scope: Construct, id: string, props: CostControlConstructProps) {
    super(scope, id);
    const pk = props.partitionKeyName ?? 'pk';
    const killKey = props.killSwitchKey ?? 'killswitch';
    const account = Stack.of(this).account;

    // The topic is created FIRST so its ARN can be handed to the breaker: the breaker refuses to
    // engage on a delivery that did not come from this exact topic (see below).
    //
    // Deliberately NOT encrypted. AWS documents that a Budgets notification target topic with
    // server-side encryption enabled will silently fail to receive notifications unless the KMS key
    // policy additionally grants budgets.amazonaws.com kms:GenerateDataKey*/kms:Decrypt - so
    // "encrypt every topic" applied here would take the money backstop offline with no error
    // surfaced anywhere. AWS also documents that Budgets cannot publish to an SNS topic in a
    // DIFFERENT account, which is why the confused-deputy conditions below can safely pin
    // aws:SourceAccount to this account with no legitimate cross-account case to accommodate.
    const topic = new Topic(this, 'BudgetAlarmTopic');

    const breakerLogs = opsLogGroup(this, 'CircuitBreakerLogs'); // bounded retention (design Part 4)
    const breaker = new NodejsFunction(this, 'CircuitBreaker', {
      runtime: Runtime.NODEJS_24_X,
      entry: ENTRY,
      handler: 'handler',
      timeout: Duration.seconds(30),
      bundling: { externalModules: [] }, // bundle the pinned DynamoDB SDK
      logGroup: breakerLogs,
      environment: {
        COST_TABLE_NAME: props.costTable.tableName,
        PARTITION_KEY_NAME: pk,
        KILL_SWITCH_KEY: killKey,
        // The breaker VALIDATES before engaging: the delivery must arrive from this topic and carry
        // an AWS Budgets notification naming this account. Conditioning the topic policy narrows
        // who can deliver; this is the check that decides whether to trip, and it is the half that
        // survives a future loosening of the policy.
        BUDGET_TOPIC_ARN: topic.topicArn,
        EXPECTED_ACCOUNT_ID: account,
      },
    });
    props.costTable.grant(breaker, 'dynamodb:PutItem'); // only needs to write the kill-switch item (Codex Low)
    topic.addSubscription(new LambdaSubscription(breaker));

    // AWS Budgets must be allowed to publish to the topic (the service, not an account principal).
    //
    // CONFUSED-DEPUTY PREVENTION. Unconditioned, this statement lets budgets.amazonaws.com publish
    // here on behalf of ANY AWS account: anyone who learns the topic ARN creates a $0.01 budget in
    // their own account, points it at this ARN, and trips our kill-switch - a remote, unauthenticated
    // full outage of /query requiring a manual reset. aws:SourceAccount + aws:SourceArn confine the
    // grant to budgets owned by THIS account.
    // https://docs.aws.amazon.com/cost-management/latest/userguide/cross-service-confused-deputy-prevention.html
    //
    // Two details that are easy to get wrong, both of which fail CLOSED and SILENTLY:
    //   * The region segment is EMPTY (`arn:aws:budgets::<account>:budget/*`). Budgets is a global
    //     service; inserting eu-west-1 there matches nothing.
    //   * The match is ArnLike over a WILDCARD, never StringEquals on a full budget ARN. AWS does
    //     not document the exact ARN Budgets stamps on a notification, so a pinned value that turns
    //     out to be wrong drops every notification - the kill-switch goes offline with no error,
    //     no alarm and no log anywhere. The wildcard is as tight as it can be made safely.
    topic.addToResourcePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        principals: [new ServicePrincipal('budgets.amazonaws.com')],
        actions: ['SNS:Publish'],
        resources: [topic.topicArn],
        conditions: {
          StringEquals: { 'aws:SourceAccount': account },
          ArnLike: { 'aws:SourceArn': `arn:aws:budgets::${account}:budget/*` },
        },
      }),
    );

    // ENGAGING THE KILL-SWITCH IS NOT SILENT. Writing the item takes every agentic call offline
    // until someone manually resets it; before this, the breaker told nobody, and the only alarm in
    // this construct fires when the breaker ERRORS - so a clean, successful trip made the whole
    // system go dark with zero notification. The breaker logs KILL_SWITCH_ENGAGED_LOG_EVENT on
    // engage; both sides import that constant, so a rename cannot silently unhook the alert.
    //
    // A metric filter (rather than an SNS publish from inside the Lambda) keeps the breaker's
    // runtime dependencies and IAM unchanged - see .fragments/cost-controls.md for the trade-off.
    if (props.opsTopic) {
      const engaged = new MetricFilter(this, 'KillSwitchEngagedFilter', {
        logGroup: breakerLogs,
        // Term match, not a JSON selector: Lambda's default TEXT log format prefixes each line with
        // a timestamp and request id, so the line is not parseable as JSON.
        filterPattern: FilterPattern.literal(`"${KILL_SWITCH_ENGAGED_LOG_EVENT}"`),
        metricNamespace: 'RagCostControl',
        metricName: 'KillSwitchEngaged',
        metricValue: '1',
        defaultValue: 0, // report zeros so the alarm has data instead of sitting in INSUFFICIENT
      });
      opsAlarm(this, 'KillSwitchEngagedAlarm', {
        topic: props.opsTopic,
        metric: engaged.metric({ statistic: 'Sum', period: Duration.minutes(1) }),
        threshold: 1,
        alarmDescription:
          'Cost kill-switch ENGAGED - every agentic /query call is now refused until it is manually reset',
      });

      // If the breaker itself errors, the kill-switch may not trip on a budget breach - alarm on it.
      opsAlarm(this, 'CircuitBreakerErrorsAlarm', {
        topic: props.opsTopic,
        metric: breaker.metricErrors({ period: Duration.minutes(5) }),
        threshold: 1,
        alarmDescription: 'Cost circuit-breaker Lambda erroring - the kill-switch may not trip on a budget breach',
      });
    }

    // Daily ACTUAL-cost budget; at 100% of the limit it notifies the topic → breaker trips.
    new CfnBudget(this, 'DailyBudget', {
      budget: {
        budgetType: 'COST',
        timeUnit: 'DAILY',
        budgetLimit: { amount: props.dailyBudgetUsd ?? 50, unit: 'USD' },
        // SCOPED to this project's cost-allocation tag. Without this filter the budget is
        // account-wide, and project-agent - which shares this account (D-21) - would trip our
        // kill-switch by spending its own money. See COST_TAG_FILTER in infra/config.ts for the
        // Billing-console activation step this depends on.
        costFilters: { TagKeyValue: [props.costTagFilter ?? COST_TAG_FILTER] },
      },
      notificationsWithSubscribers: [
        {
          notification: {
            notificationType: 'ACTUAL',
            comparisonOperator: 'GREATER_THAN',
            threshold: 100, // percent of the daily limit
            thresholdType: 'PERCENTAGE',
          },
          subscribers: [{ subscriptionType: 'SNS', address: topic.topicArn }],
        },
      ],
    });

    // Region note: AWS Budgets is a global service; this construct still lives in the eu-west-1
    // stack - no cross-region resources are created here.
  }
}
