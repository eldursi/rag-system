// ConfluenceIngestionConstruct: the nightly custom Confluence-to-S3 export Lambda (docs/09
// Phase 3, ADR-0017 multimodal capture). Mirrors IngestionConstruct's shape: stdlib-only Python
// (no Docker/bundling), EventBridge nightly, SQS DLQ, least-privilege IAM.
//
// Pages land under confluence/ (indexed by the KB data source); attachments (images/PDFs) land
// under confluence-attachments/ (NOT indexed — raw multimodal evidence for the Bedrock Data
// Automation text-extraction slice). ADR-0010: only allowlisted, employee-readable spaces sync;
// the Lambda fails closed with zero spaces configured.
import { Duration, Stack } from 'aws-cdk-lib';
import { Runtime, Code, Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction as LambdaTarget } from 'aws-cdk-lib/aws-events-targets';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ASSET = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'ingestion');

export interface ConfluenceIngestionConstructProps {
  readonly corpusBucket: IBucket;
  readonly knowledgeBaseId: string;
  readonly dataSourceId: string;
  readonly confluenceSecret: ISecret; // JSON {"email": "...", "token": "..."} — Cloud Basic auth
  readonly confluenceBaseUrl: string;
  // ADR-0010: the employee-readable, org-wide-approved spaces. Empty = Lambda refuses at cold start.
  readonly allowedSpaces: readonly string[];
  readonly schedule?: Schedule;
  readonly scheduleEnabled?: boolean;
  // false → the Step Functions sync workflow owns StartIngestionJob (TRIGGER_INGESTION=false).
  readonly triggerIngestion?: boolean;
  // Ops-alerts topic (design Part 4): a DLQ-not-empty alarm publishes here. Omitted by RagStack.
  readonly opsTopic?: ITopic;
}

export class ConfluenceIngestionConstruct extends Construct {
  readonly fn: LambdaFunction;

  constructor(scope: Construct, id: string, props: ConfluenceIngestionConstructProps) {
    super(scope, id);
    const stack = Stack.of(this);

    const dlq = new Queue(this, 'ConfluenceDlq', { retentionPeriod: Duration.days(14) });

    this.fn = new LambdaFunction(this, 'ExportFn', {
      runtime: Runtime.PYTHON_3_12,
      code: Code.fromAsset(ASSET, {
        exclude: ['tests', '**/__pycache__', '*.md', 'requirements.txt', '.venv', '.pytest_cache'],
      }),
      handler: 'confluence_export.handler.lambda_handler',
      timeout: Duration.minutes(10),
      memorySize: 512,
      deadLetterQueue: dlq,
      logGroup: opsLogGroup(this, 'ExportFnLogs'), // bounded retention (design Part 3)
      environment: {
        S3_BUCKET: props.corpusBucket.bucketName,
        KNOWLEDGE_BASE_ID: props.knowledgeBaseId,
        DATA_SOURCE_ID: props.dataSourceId,
        CONFLUENCE_BASE_URL: props.confluenceBaseUrl,
        CONFLUENCE_SECRET_ARN: props.confluenceSecret.secretArn,
        CONFLUENCE_SPACES: props.allowedSpaces.join(','),
        ...(props.triggerIngestion === false ? { TRIGGER_INGESTION: 'false' } : {}),
      },
    });

    // Least-privilege: the three prefixes this exporter owns — indexed pages, raw attachments,
    // and its manifest. Never the whole bucket, never gitlab/.
    props.corpusBucket.grantReadWrite(this.fn, 'confluence/*');
    props.corpusBucket.grantReadWrite(this.fn, 'confluence-attachments/*');
    props.corpusBucket.grantReadWrite(this.fn, 'ingestion-state/*');
    props.confluenceSecret.grantRead(this.fn);
    this.fn.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ['bedrock:StartIngestionJob'],
        resources: [
          stack.formatArn({ service: 'bedrock', resource: 'knowledge-base', resourceName: props.knowledgeBaseId }),
        ],
      }),
    );

    // Nightly at 03:30 UTC — offset from the GitLab export (03:00) so the two StartIngestionJob
    // triggers don't collide on the shared data source (ConflictException is benign but noisy).
    new Rule(this, 'NightlySchedule', {
      schedule: props.schedule ?? Schedule.cron({ minute: '30', hour: '3' }),
      enabled: props.scheduleEnabled ?? true,
      targets: [new LambdaTarget(this.fn, { deadLetterQueue: dlq })],
    });

    // A message in the DLQ = a failed Confluence export → pages/attachments stopped updating.
    if (props.opsTopic) {
      opsAlarm(this, 'DlqAlarm', {
        topic: props.opsTopic,
        metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: 'Maximum' }),
        threshold: 1,
        alarmDescription: 'Confluence export failed — messages in the Confluence DLQ',
      });
    }
  }
}
