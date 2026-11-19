// ConfluenceIngestionConstruct: the Confluence export Lambda (Confluence adapter on the shared
// engine, D-50). Same shape and the same two modes as IngestionConstruct: its own schedule (the
// deleted legacy RagStack's mode, D-109); driven by the sync workflow in RagIngestionStack (D-28, D-70).
// Pages land under confluence/. ADR-0010: only allowlisted, employee-readable spaces sync; the
// Lambda fails closed with zero spaces configured.
import { Schedule } from 'aws-cdk-lib/aws-events';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import {
  addPythonExportLambda,
  allowlistJson,
  addQuarantineAlarm,
  addBudgetStopAlarm,
  addStaleProjectAlarm,
  grantSourceLease,
} from './python-export-lambda.js';

export interface ConfluenceIngestionConstructProps {
  readonly corpusBucket: IBucket;
  readonly knowledgeBaseId: string;
  readonly dataSourceId: string;
  readonly confluenceSecret: ISecret; // JSON {"email": "...", "token": "..."} - Cloud Basic auth
  readonly confluenceBaseUrl: string;
  // ADR-0010: the employee-readable, org-wide-approved spaces. The list ships as `allowed-spaces.json` in the
  // deployment package (D-121). Empty = Lambda refuses at cold start.
  readonly allowedSpaces: readonly string[];
  readonly schedule?: Schedule;
  readonly scheduleEnabled?: boolean;
  // false → the Step Functions sync workflow owns StartIngestionJob (TRIGGER_INGESTION=false).
  readonly triggerIngestion?: boolean;
  // Ops-alerts topic (D-76): the export `Errors`, quarantine and stale-space alarms publish here.
  readonly opsTopic?: ITopic;
  // The control table holding the source-ownership lease (D-28). The exporter takes the lease as
  // its FIRST action, before any S3/exact/sync-state write, so two overlapping executions can
  // never both write this source. Optional: a legacy/standalone stack without the sync workflow
  // simply runs unleased, exactly as before.
  readonly controlTable?: ITable;
  // Pass `SOURCE_LEASE_SECONDS` (D-28); it must outlive the Lambda timeout. No default on purpose.
  readonly leaseSeconds: number;
}

export class ConfluenceIngestionConstruct extends Construct {
  readonly fn: LambdaFunction;

  constructor(scope: Construct, id: string, props: ConfluenceIngestionConstructProps) {
    super(scope, id);

    // Shared bundle (DLQ + Lambda-from-asset + opsLogGroup + schedule + Errors alarm +
    // StartIngestionJob grant) - construct IDs ('ConfluenceDlq', 'ExportFn') match this
    // construct's pre-refactor IDs exactly so logical IDs (and the stateful DLQ/log group) don't
    // move.
    const { fn } = addPythonExportLambda(this, {
      dlqId: 'ConfluenceDlq',
      fnId: 'ExportFn',
      handler: 'confluence_export.handler.lambda_handler',
      environment: {
        S3_BUCKET: props.corpusBucket.bucketName,
        KNOWLEDGE_BASE_ID: props.knowledgeBaseId,
        DATA_SOURCE_ID: props.dataSourceId,
        CONFLUENCE_BASE_URL: props.confluenceBaseUrl,
        CONFLUENCE_SECRET_ARN: props.confluenceSecret.secretArn,
        ...(props.triggerIngestion === false ? { TRIGGER_INGESTION: 'false' } : {}),
        SOURCE_NAME: 'confluence',
        ...(props.controlTable
          ? {
              CONTROL_TABLE_NAME: props.controlTable.tableName,
              SOURCE_LEASE_SECONDS: String(props.leaseSeconds),
            }
          : {}),
      },
      // D-121: the space list is a bundled file, not an env var (Lambda env vars: 4 KB in total).
      bundledFiles: { 'allowed-spaces.json': allowlistJson(props.allowedSpaces) },
      // Deleted legacy RagStack only (D-109): 03:30 UTC, offset from the GitLab export (03:00) because there both
      // exporters start jobs on ONE shared data source. RagIngestionStack has one data source per
      // prefix and the sync workflow runs the branches in sequence (D-13, D-28).
      schedule: props.schedule ?? Schedule.cron({ minute: '30', hour: '3' }),
      scheduleEnabled: props.scheduleEnabled ?? true,
      knowledgeBaseId: props.knowledgeBaseId,
      opsTopic: props.opsTopic,
      alarmDescription: 'Confluence export failed',
    });
    this.fn = fn;

    // Least-privilege grants DISTINCT to this exporter: the two prefixes it owns - indexed
    // pages and its sync state (never the whole bucket, never gitlab/) - plus its Secrets Manager
    // read.
    props.corpusBucket.grantReadWrite(this.fn, 'confluence/*');
    props.corpusBucket.grantReadWrite(this.fn, 'ingestion-state/*');
    props.confluenceSecret.grantRead(this.fn);
    // The source-ownership lease (D-28) - one shared definition, see grantSourceLease.
    if (props.controlTable) {
      grantSourceLease(this.fn, props.controlTable, 'confluence');
    }
    if (props.opsTopic) {
      addQuarantineAlarm(this, this.fn, props.opsTopic, 'confluence');
      addStaleProjectAlarm(this, this.fn, props.opsTopic, 'confluence');
      addBudgetStopAlarm(this, this.fn, props.opsTopic, 'confluence');
    }

  }
}
