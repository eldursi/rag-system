// PythonExportLambda: the shared bundle behind the three Python export constructs
// (ingestion-construct.ts, confluence-ingestion-construct.ts, attachment-extract-construct.ts) -
// a 14-day SQS DLQ, a PYTHON_3_12 Lambda built from the same `ingestion/` asset (same exclude
// list), a bounded-retention opsLogGroup, a nightly EventBridge Rule targeting the Lambda (with
// the DLQ wired for failed async invocations), the verbatim `bedrock:StartIngestionJob` grant, and
// a DLQ-not-empty ops alarm. Three copies of this bundle used to drift independently.
//
// Deliberately a plain helper FUNCTION, not an L3 Construct subclass (Codex High review, Commit
// 4): a child construct inserts a new construct-path segment, which changes every nested
// resource's CloudFormation logical ID - CloudFormation would then delete+recreate the DLQ and
// log group, both of which are STATEFUL (in-flight failed messages / log history). Calling this
// helper with the CALLER's OWN `this` as `scope`, and the SAME construct IDs the three
// constructs already used, keeps every logical ID byte-identical. Verified: `cdk synth`
// before/after this refactor shows zero logical-ID adds/deletes for the DLQs/Lambdas/log
// groups/rules/alarms it touches.
//
// Each construct's DISTINCT IAM (Confluence's Secrets Manager read, attachment's BDA grants +
// prefixes) stays OUT of this helper - added by the caller after invoking it. The helper owns
// only what is truly shared across all three.
import { Duration, Stack } from 'aws-cdk-lib';
import { Runtime, Code, Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction as LambdaTarget } from 'aws-cdk-lib/aws-events-targets';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ASSET = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'ingestion');
const ASSET_EXCLUDE = ['tests', '**/__pycache__', '*.md', 'requirements.txt', '.venv', '.pytest_cache'];

export interface PythonExportLambdaProps {
  // Construct IDs - MUST match each caller's pre-refactor IDs exactly so logical IDs don't move.
  readonly dlqId: string;
  readonly fnId: string;
  readonly handler: string;
  readonly timeout: Duration;
  readonly memorySize?: number; // default 512 (all three today)
  readonly environment: Record<string, string>;
  readonly schedule: Schedule;
  readonly scheduleEnabled: boolean;
  readonly scheduleId?: string; // default 'NightlySchedule' (all three today)
  // Bedrock StartIngestionJob grant target (the KB this exporter's data source belongs to).
  readonly knowledgeBaseId: string;
  // Ops-alerts topic (design Part 4). When provided, a DLQ-not-empty alarm publishes here.
  readonly opsTopic?: ITopic;
  readonly alarmId?: string; // default 'DlqAlarm' (all three today)
  readonly alarmDescription: string;
}

export interface PythonExportLambdaResult {
  readonly fn: LambdaFunction;
  readonly dlq: Queue;
}

export function addPythonExportLambda(scope: Construct, props: PythonExportLambdaProps): PythonExportLambdaResult {
  const stack = Stack.of(scope);

  // DLQ for failed async invocations - a failed nightly run lands here for inspection/retry
  // rather than vanishing.
  const dlq = new Queue(scope, props.dlqId, { retentionPeriod: Duration.days(14) });

  // Stdlib-only handlers → zip the source as-is, no pip/Docker bundling.
  const fn = new LambdaFunction(scope, props.fnId, {
    runtime: Runtime.PYTHON_3_12,
    code: Code.fromAsset(ASSET, { exclude: ASSET_EXCLUDE }),
    handler: props.handler,
    timeout: props.timeout,
    memorySize: props.memorySize ?? 512,
    deadLetterQueue: dlq,
    logGroup: opsLogGroup(scope, `${props.fnId}Logs`), // bounded retention (design Part 3)
    environment: props.environment,
  });

  fn.addToRolePolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['bedrock:StartIngestionJob'],
      resources: [
        stack.formatArn({ service: 'bedrock', resource: 'knowledge-base', resourceName: props.knowledgeBaseId }),
      ],
    }),
  );

  // Nightly schedule - created always, ENABLED only when the caller says so.
  new Rule(scope, props.scheduleId ?? 'NightlySchedule', {
    schedule: props.schedule,
    enabled: props.scheduleEnabled,
    targets: [new LambdaTarget(fn, { deadLetterQueue: dlq })],
  });

  // A message in the DLQ = a failed export run → the corpus/index stopped updating. Alarm on it.
  if (props.opsTopic) {
    opsAlarm(scope, props.alarmId ?? 'DlqAlarm', {
      topic: props.opsTopic,
      metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }),
      threshold: 1,
      alarmDescription: props.alarmDescription,
    });
  }

  return { fn, dlq };
}
