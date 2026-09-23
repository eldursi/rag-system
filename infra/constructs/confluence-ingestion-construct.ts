// ConfluenceIngestionConstruct: the nightly custom Confluence-to-S3 export Lambda (docs/09
// Phase 3, ADR-0017 multimodal capture). Mirrors IngestionConstruct's shape: stdlib-only Python
// (no Docker/bundling), EventBridge nightly, SQS DLQ, least-privilege IAM.
//
// Pages land under confluence/ (indexed by the KB data source); attachments (images/PDFs) land
// under confluence-attachments/ (NOT indexed - raw multimodal evidence for the Bedrock Data
// Automation text-extraction slice). ADR-0010: only allowlisted, employee-readable spaces sync;
// the Lambda fails closed with zero spaces configured.
import { Duration } from 'aws-cdk-lib';
import { Schedule } from 'aws-cdk-lib/aws-events';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { addPythonExportLambda } from './python-export-lambda.js';

export interface ConfluenceIngestionConstructProps {
  readonly corpusBucket: IBucket;
  readonly knowledgeBaseId: string;
  readonly dataSourceId: string;
  readonly confluenceSecret: ISecret; // JSON {"email": "...", "token": "..."} - Cloud Basic auth
  readonly confluenceBaseUrl: string;
  // ADR-0010: the employee-readable, org-wide-approved spaces. Empty = Lambda refuses at cold start.
  readonly allowedSpaces: readonly string[];
  // Text-only is the default. Attachment listing/download/capture is an explicit later opt-in.
  readonly captureAttachments?: boolean;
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

    // Shared bundle (DLQ + Lambda-from-asset + opsLogGroup + nightly schedule + DLQ alarm +
    // StartIngestionJob grant) - construct IDs ('ConfluenceDlq', 'ExportFn') match this
    // construct's pre-refactor IDs exactly so logical IDs (and the stateful DLQ/log group) don't
    // move.
    const { fn } = addPythonExportLambda(this, {
      dlqId: 'ConfluenceDlq',
      fnId: 'ExportFn',
      handler: 'confluence_export.handler.lambda_handler',
      timeout: Duration.minutes(10),
      environment: {
        S3_BUCKET: props.corpusBucket.bucketName,
        KNOWLEDGE_BASE_ID: props.knowledgeBaseId,
        DATA_SOURCE_ID: props.dataSourceId,
        CONFLUENCE_BASE_URL: props.confluenceBaseUrl,
        CONFLUENCE_SECRET_ARN: props.confluenceSecret.secretArn,
        CONFLUENCE_SPACES: props.allowedSpaces.join(','),
        CAPTURE_ATTACHMENTS: props.captureAttachments ? 'true' : 'false',
        ...(props.triggerIngestion === false ? { TRIGGER_INGESTION: 'false' } : {}),
      },
      // Nightly at 03:30 UTC - offset from the GitLab export (03:00) so the two
      // StartIngestionJob triggers don't collide on the shared data source (ConflictException is
      // benign but noisy).
      schedule: props.schedule ?? Schedule.cron({ minute: '30', hour: '3' }),
      scheduleEnabled: props.scheduleEnabled ?? true,
      knowledgeBaseId: props.knowledgeBaseId,
      opsTopic: props.opsTopic,
      alarmDescription: 'Confluence export failed - messages in the Confluence DLQ',
    });
    this.fn = fn;

    // Least-privilege grants DISTINCT to this exporter: the three prefixes it owns - indexed
    // pages and its manifest (never the whole bucket, never gitlab/) - plus its Secrets Manager
    // read. Attachment permissions exist only while the capture feature is explicitly enabled.
    props.corpusBucket.grantReadWrite(this.fn, 'confluence/*');
    if (props.captureAttachments) {
      props.corpusBucket.grantReadWrite(this.fn, 'confluence-attachments/*');
    }
    props.corpusBucket.grantReadWrite(this.fn, 'ingestion-state/*');
    props.confluenceSecret.grantRead(this.fn);
  }
}
