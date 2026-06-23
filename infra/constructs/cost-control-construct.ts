// CostControlConstruct: the money backstop (ticket #14, ADR-0007 layer 3). A daily AWS Budgets
// alarm publishes to an SNS topic; a circuit-breaker Lambda engages the kill-switch (a DynamoDB
// item in the cost table). The real-time query-count cap + kill-switch CHECK already live in the
// DynamoCostGuard adapter — this construct adds the automated trip.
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
import { Construct } from 'constructs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ENTRY = join(dirname(fileURLToPath(import.meta.url)), '..', 'lambdas', 'circuit-breaker', 'index.ts');

export interface CostControlConstructProps {
  readonly costTable: ITable;
  readonly partitionKeyName?: string; // default 'pk' (matches DynamoCostGuard)
  readonly killSwitchKey?: string; // default 'killswitch'
  // Daily cost ceiling (USD). ADR-0007 sets ~£40/day (≈2× expected) — default 50 USD; tune after
  // the bake-off bill is known. Breaching it trips the kill-switch.
  readonly dailyBudgetUsd?: number;
}

export class CostControlConstruct extends Construct {
  constructor(scope: Construct, id: string, props: CostControlConstructProps) {
    super(scope, id);
    const stack = Stack.of(this);
    const pk = props.partitionKeyName ?? 'pk';
    const killKey = props.killSwitchKey ?? 'killswitch';

    const breaker = new NodejsFunction(this, 'CircuitBreaker', {
      runtime: Runtime.NODEJS_20_X,
      entry: ENTRY,
      handler: 'handler',
      timeout: Duration.seconds(30),
      bundling: { externalModules: [] }, // bundle the pinned DynamoDB SDK
      environment: { COST_TABLE_NAME: props.costTable.tableName, PARTITION_KEY_NAME: pk, KILL_SWITCH_KEY: killKey },
    });
    props.costTable.grant(breaker, 'dynamodb:PutItem'); // only needs to write the kill-switch item (Codex Low)

    const topic = new Topic(this, 'BudgetAlarmTopic');
    topic.addSubscription(new LambdaSubscription(breaker));
    // AWS Budgets must be allowed to publish to the topic (the service, not an account principal).
    topic.addToResourcePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        principals: [new ServicePrincipal('budgets.amazonaws.com')],
        actions: ['SNS:Publish'],
        resources: [topic.topicArn],
      }),
    );

    // Daily ACTUAL-cost budget; at 100% of the limit it notifies the topic → breaker trips.
    new CfnBudget(this, 'DailyBudget', {
      budget: {
        budgetType: 'COST',
        timeUnit: 'DAILY',
        budgetLimit: { amount: props.dailyBudgetUsd ?? 50, unit: 'USD' },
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
    // stack (Stack.of(this).region) — no cross-region resources are created here.
    void stack;
  }
}
