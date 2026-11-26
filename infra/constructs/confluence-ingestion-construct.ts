// ConfluenceIngestionConstruct: the Confluence export Lambda (Confluence adapter on the shared
// engine, D-50). Same shape as IngestionConstruct: the ExportAll and IngestAll machines invoke it
// with a sync protocol action (design 69, D-133); it has no schedule of its own.
// Pages land under confluence/. ADR-0010: only allowlisted, employee-readable spaces sync; the
// Lambda fails closed with zero spaces configured.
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
  addStaleProjectAlarm,
  grantSourceLease,
} from './python-export-lambda.js';

export interface ConfluenceIngestionConstructProps {
  readonly corpusBucket: IBucket;
  readonly confluenceSecret: ISecret; // JSON {"email": "...", "token": "..."} - Cloud Basic auth
  readonly confluenceBaseUrl: string;
  // ADR-0010: the employee-readable, org-wide-approved spaces. The list ships as `allowed-spaces.json` in the
  // deployment package (D-121). Empty = Lambda refuses at cold start.
  readonly allowedSpaces: readonly string[];
  // Ops-alerts topic (D-76): the export `Errors`, quarantine and stale-space alarms publish here.
  readonly opsTopic?: ITopic;
  // The control table holding the source-ownership lease (D-28). The exporter takes the lease as
  // its FIRST action, before any S3/exact/sync-state write, so two overlapping executions can
  // never both write this source. Optional: a legacy/standalone stack without the sync workflow
  // simply runs unleased, exactly as before.
  readonly controlTable?: ITable;
  // Pass `SOURCE_LOCK` in seconds (design 69 section 6.2); it must outlive every machine timeout. No default.
  readonly leaseSeconds: number;
}

export class ConfluenceIngestionConstruct extends Construct {
  readonly fn: LambdaFunction;

  constructor(scope: Construct, id: string, props: ConfluenceIngestionConstructProps) {
    super(scope, id);

    // Shared bundle (Lambda-from-asset + opsLogGroup + Errors and Duration alarms) - the construct ID
    // ('ExportFn') matches this construct's pre-refactor ID exactly so logical IDs (and the stateful
    // log group) don't move.
    const { fn } = addPythonExportLambda(this, {
      fnId: 'ExportFn',
      handler: 'confluence_export.handler.lambda_handler',
      environment: {
        S3_BUCKET: props.corpusBucket.bucketName,
        CONFLUENCE_BASE_URL: props.confluenceBaseUrl,
        CONFLUENCE_SECRET_ARN: props.confluenceSecret.secretArn,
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
      opsTopic: props.opsTopic,
      alarmDescription: 'Confluence export failed',
    });
    this.fn = fn;

    // Least-privilege grants DISTINCT to this exporter: its indexed pages and its own sync state
    // object (MANIFEST_KEY in ingestion/confluence_export/content.py; never the whole bucket, never
    // gitlab/, never the GitLab state, D-175) - plus its Secrets Manager read.
    props.corpusBucket.grantReadWrite(this.fn, 'confluence/*');
    props.corpusBucket.grantReadWrite(this.fn, 'ingestion-state/confluence-manifest.json');
    props.confluenceSecret.grantRead(this.fn);
    // The source-ownership lease (D-28) - one shared definition, see grantSourceLease.
    if (props.controlTable) {
      grantSourceLease(this.fn, props.controlTable, 'confluence');
    }
    if (props.opsTopic) {
      addQuarantineAlarm(this, this.fn, props.opsTopic, 'confluence');
      addStaleProjectAlarm(this, this.fn, props.opsTopic, 'confluence');
    }

  }
}
