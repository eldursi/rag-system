// IngestionConstruct: the nightly GitLab export pipeline (ticket #11). A Python Lambda (the
// `ingestion/` package) runs on an EventBridge schedule, exports employee-readable Markdown to the
// corpus bucket with SHA-gated idempotent writes, tombstones removals, writes exact-lookup rows,
// and triggers the managed KB's incremental sync.
//
// NO bundling step (no Docker): the Lambda is stdlib-only (urllib for GitLab) + the runtime's boto3,
// so `Code.fromAsset` zips the source directly. See ingestion/gitlab_export/gitlab_client.py.
//
// Current proof: this construct is part of the deployed single RagStack. Real GitLab credentials
// and source-owner-approved project scopes remain pre-launch configuration; StartIngestionJob is
// live-proven for the managed KB sync path.
import { Duration, Stack } from 'aws-cdk-lib';
import { Runtime, Code, Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction as LambdaTarget } from 'aws-cdk-lib/aws-events-targets';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ASSET = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'ingestion');

export interface IngestionConstructProps {
  readonly corpusBucket: IBucket;
  readonly exactTable: ITable;
  readonly knowledgeBaseId: string;
  readonly dataSourceId: string;
  readonly gitlabTokenSecret: ISecret;
  readonly gitlabBaseUrl: string;
  // ADR-0010: the employee-readable, org-wide-approved projects/paths. Empty projects is rejected
  // at Lambda cold start (closed by default).
  readonly allowedProjects: readonly string[];
  readonly allowedPathPrefixes?: readonly string[];
  // Nightly by default (03:00 UTC). The MVP deliverable is nightly (on-merge webhook is a follow).
  readonly schedule?: Schedule;
  // Whether the nightly schedule is ENABLED. The Lambda + DLQ are always created so a `cdk deploy`
  // provisions everything, but a dev stack with no GitLab projects configured leaves the schedule
  // OFF — otherwise the nightly run is guaranteed to fail (no projects) and fill the DLQ.
  readonly scheduleEnabled?: boolean;
  // false → the Step Functions sync workflow owns StartIngestionJob (TRIGGER_INGESTION=false);
  // the Lambda only writes evidence. Default true (self-triggering, the pre-workflow behavior).
  readonly triggerIngestion?: boolean;
  // Ops-alerts topic (design Part 4). When provided, a DLQ-not-empty alarm publishes here — a
  // message in the DLQ means a nightly export failed and indexing silently stopped. Omitted by the
  // legacy RagStack (being retired), so no alarm is created there.
  readonly opsTopic?: ITopic;
}

export class IngestionConstruct extends Construct {
  readonly fn: LambdaFunction;

  constructor(scope: Construct, id: string, props: IngestionConstructProps) {
    super(scope, id);
    const stack = Stack.of(this);

    // DLQ for failed async invocations (ticket #11 "DLQ on failure") — a failed nightly run lands
    // here for inspection/retry rather than vanishing.
    const dlq = new Queue(this, 'IngestionDlq', { retentionPeriod: Duration.days(14) });

    this.fn = new LambdaFunction(this, 'ExportFn', {
      runtime: Runtime.PYTHON_3_12,
      // Stdlib-only handler → zip the source as-is, no pip/Docker bundling. Exclude non-runtime files.
      code: Code.fromAsset(ASSET, {
        exclude: ['tests', '**/__pycache__', '*.md', 'requirements.txt', '.venv', '.pytest_cache'],
      }),
      handler: 'gitlab_export.handler.lambda_handler',
      timeout: Duration.minutes(10),
      memorySize: 512,
      deadLetterQueue: dlq,
      logGroup: opsLogGroup(this, 'ExportFnLogs'), // bounded retention (design Part 3)
      environment: {
        S3_BUCKET: props.corpusBucket.bucketName,
        EXACT_TABLE_NAME: props.exactTable.tableName,
        KNOWLEDGE_BASE_ID: props.knowledgeBaseId,
        DATA_SOURCE_ID: props.dataSourceId,
        GITLAB_BASE_URL: props.gitlabBaseUrl,
        GITLAB_TOKEN_SECRET_ARN: props.gitlabTokenSecret.secretArn,
        ALLOWED_PROJECTS: props.allowedProjects.join(','),
        ALLOWED_PATH_PREFIXES: (props.allowedPathPrefixes ?? []).join(','),
        ...(props.triggerIngestion === false ? { TRIGGER_INGESTION: 'false' } : {}),
        // AWS_REGION is set by the Lambda runtime; config.py reads it (defaults to eu-west-1).
      },
    });

    // Least-privilege grants. Scope object access to the two prefixes ingestion owns (Codex
    // Medium): the corpus content under gitlab/ and the manifest under ingestion-state/ — not the
    // whole bucket. (ListBucket stays bucket-wide via the grant helper; tighten with an s3:prefix
    // condition at the least-privilege DoD pass.)
    props.corpusBucket.grantReadWrite(this.fn, 'gitlab/*'); // write/delete .md + sidecars
    props.corpusBucket.grantReadWrite(this.fn, 'ingestion-state/*'); // read/write the SHA manifest
    props.exactTable.grantWriteData(this.fn); // PutItem/DeleteItem for exact-lookup rows
    props.gitlabTokenSecret.grantRead(this.fn);
    this.fn.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ['bedrock:StartIngestionJob'],
        resources: [
          stack.formatArn({ service: 'bedrock', resource: 'knowledge-base', resourceName: props.knowledgeBaseId }),
        ],
      }),
    );

    // Nightly schedule (default 03:00 UTC) — created always, ENABLED only when configured.
    new Rule(this, 'NightlySchedule', {
      schedule: props.schedule ?? Schedule.cron({ minute: '0', hour: '3' }),
      enabled: props.scheduleEnabled ?? true,
      targets: [new LambdaTarget(this.fn, { deadLetterQueue: dlq })],
    });

    // A message in the DLQ = a failed nightly export → the corpus stopped updating. Alarm on it.
    if (props.opsTopic) {
      opsAlarm(this, 'DlqAlarm', {
        topic: props.opsTopic,
        metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }),
        threshold: 1,
        alarmDescription: 'GitLab export failed — messages in the ingestion DLQ',
      });
    }
  }
}
