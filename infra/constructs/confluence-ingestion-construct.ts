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
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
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
  // The control table holding the source-ownership lease (F4). The exporter takes the lease as
  // its FIRST action, before any S3/exact/manifest mutation, so two overlapping executions can
  // never both write this source. Optional: a legacy/standalone stack without the sync workflow
  // simply runs unleased, exactly as before.
  readonly controlTable?: ITable;
  // How long the lease is held. It MUST exceed this Lambda's own timeout by a wide margin, so an
  // expired lease proves the writer is dead rather than merely slow - that is what makes handing
  // ownership to another execution safe.
  //
  // REQUIRED, and deliberately un-defaulted. This used to be optional with a `?? 14400` fallback -
  // a second, silent statement of the 4-hour window that `SOURCE_LEASE_SECONDS` already derives
  // from `SYNC_MACHINE_TIMEOUT` eight lines from where that timeout is defined. Raising the machine
  // timeout would have updated the derived path and left a hard-coded 4 hours behind here,
  // reintroducing exactly the gap the derivation exists to close. Pass `SOURCE_LEASE_SECONDS`.
  readonly leaseSeconds: number;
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
        SOURCE_NAME: 'confluence',
        ...(props.controlTable
          ? {
              CONTROL_TABLE_NAME: props.controlTable.tableName,
              SOURCE_LEASE_SECONDS: String(props.leaseSeconds),
            }
          : {}),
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
    // The source-ownership lease (F4). Scoped to the `lock#*` partition keys, NOT the whole
    // control table: that table also holds the urgent-withdrawal `pause` item and the `source#*`
    // watermarks, which only the sync workflow may write. A blanket grantReadWriteData would let
    // an exporter bug clear an operator's withdrawal pause or forge a verified watermark.
    if (props.controlTable) {
      this.fn.addToRolePolicy(
        new PolicyStatement({
          actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem'],
          resources: [props.controlTable.tableArn],
          conditions: {
            // This exporter's OWN lease key, not `lock#*`. Both exporters previously carried the
            // identical wildcard, so either could take, forge or delete the OTHER source's lease -
            // defeating across sources the very mutual exclusion the lease provides within one.
            // The source is known at synth time, so an exact match costs nothing and grants less.
            'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': [`lock#confluence`] },
            // ForAllValues evaluates TRUE when the request carries no values for the key at all,
            // which AWS explicitly warns about on an Allow. The three actions granted here always
            // populate LeadingKeys, so this is closed today - this makes it closed by construction
            // if a key-less operation (Scan, PartiQL) is ever added to the action list.
            Null: { 'dynamodb:LeadingKeys': 'false' },
          },
        }),
      );
    }

  }
}
