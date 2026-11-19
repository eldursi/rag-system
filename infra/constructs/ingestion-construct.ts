// IngestionConstruct: the GitLab export Lambda (the `ingestion/` package, GitLab adapter on the
// shared engine, D-50). It exports employee-readable Markdown (ADR-0010) to the corpus bucket with
// SHA-gated writes, tombstones removals and writes exact-lookup rows. Two modes:
// - self-triggering (the deleted legacy RagStack's mode, D-109; no stack uses it now): its own
//   schedule, and it starts the KB's ingestion job itself;
// - RagIngestionStack: `triggerIngestion: false`, schedule off; the sync workflow invokes it and
//   starts the job (D-28), and the engine commits or releases the source record (D-70).
// No bundling step: the Lambda is stdlib-only plus the runtime's boto3, so `Code.fromAsset` zips
// the source directly.
import { Schedule } from 'aws-cdk-lib/aws-events';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import {
  addPythonExportLambda,
  allowlistJson,
  addQuarantineAlarm,
  addBudgetStopAlarm,
  addStaleProjectAlarm,
  grantSourceLease,
} from './python-export-lambda.js';

export interface IngestionConstructProps {
  readonly corpusBucket: IBucket;
  readonly exactTable: ITable;
  readonly knowledgeBaseId: string;
  readonly dataSourceId: string;
  readonly gitlabTokenSecret: ISecret;
  readonly gitlabBaseUrl: string;
  // ADR-0010: the employee-readable, org-wide-approved projects. Empty projects is rejected
  // at Lambda cold start (closed by default): the list ships as `allowed-projects.json` in the
  // deployment package (D-121), and `common/allowlist.py` refuses a missing or empty file. ADR-0010's control is PROJECT-level plus upstream
  // ("restricted spaces/repos/prefixes are made employee-readable upstream or excluded") - the
  // path allowlist below is a convenience narrowing, NOT the access control.
  readonly allowedProjects: readonly string[];
  // Optional narrowing to certain paths inside an already-approved project; empty (the only value
  // any caller passes today) means every .md in it. Wired end-to-end when set - env
  // ALLOWED_PATH_PREFIXES -> gitlab_client._allowed_path, segment-boundary matched so "docs" admits
  // "docs/x.md" but not "docs-private/". NOT reachable from a production deploy: the deploy config
  // validates an EXACT context-key list (`assertExactKeys` in deployment-config.ts) that does not
  // include it, so narrowing by path means editing this stack, not passing --context.
  readonly allowedPathPrefixes?: readonly string[];
  // The exporter's own schedule. Only the deleted legacy RagStack enabled it (D-109). Default 03:00 UTC.
  readonly schedule?: Schedule;
  // Whether the exporter's own schedule is ENABLED. The Lambda + DLQ are always created so a `cdk deploy`
  // provisions everything, but a dev stack with no GitLab projects configured leaves the schedule
  // OFF - otherwise the scheduled run is guaranteed to fail (no projects) and fill the DLQ.
  readonly scheduleEnabled?: boolean;
  // false → the Step Functions sync workflow owns StartIngestionJob (TRIGGER_INGESTION=false);
  // the Lambda only writes evidence. Default true (self-triggering, the pre-workflow behavior).
  readonly triggerIngestion?: boolean;
  // Ops-alerts topic (D-76). When provided, the export `Errors`, quarantine and stale-project
  // alarms publish here. Without it, no alarm is created.
  readonly opsTopic?: ITopic;
  // The control table holding the source-ownership lease (D-28). The exporter takes the lease as
  // its FIRST action, before any S3/exact/sync-state write, so two overlapping executions can
  // never both write this source. Optional: a legacy/standalone stack without the sync workflow
  // simply runs unleased, exactly as before.
  readonly controlTable?: ITable;
  // Pass `SOURCE_LEASE_SECONDS` (D-28); it must outlive the Lambda timeout. No default on purpose.
  readonly leaseSeconds: number;
}

export class IngestionConstruct extends Construct {
  readonly fn: LambdaFunction;

  constructor(scope: Construct, id: string, props: IngestionConstructProps) {
    super(scope, id);

    // Shared bundle (DLQ + Lambda-from-asset + opsLogGroup + schedule + Errors alarm +
    // StartIngestionJob grant) - construct IDs ('IngestionDlq', 'ExportFn') match this
    // construct's pre-refactor IDs exactly so logical IDs (and the stateful DLQ/log group) don't
    // move.
    const { fn } = addPythonExportLambda(this, {
      dlqId: 'IngestionDlq',
      fnId: 'ExportFn',
      handler: 'gitlab_export.handler.lambda_handler',
      environment: {
        S3_BUCKET: props.corpusBucket.bucketName,
        EXACT_TABLE_NAME: props.exactTable.tableName,
        KNOWLEDGE_BASE_ID: props.knowledgeBaseId,
        DATA_SOURCE_ID: props.dataSourceId,
        GITLAB_BASE_URL: props.gitlabBaseUrl,
        GITLAB_TOKEN_SECRET_ARN: props.gitlabTokenSecret.secretArn,
        ALLOWED_PATH_PREFIXES: (props.allowedPathPrefixes ?? []).join(','),
        ...(props.triggerIngestion === false ? { TRIGGER_INGESTION: 'false' } : {}),
        SOURCE_NAME: 'gitlab',
        ...(props.controlTable
          ? {
              CONTROL_TABLE_NAME: props.controlTable.tableName,
              SOURCE_LEASE_SECONDS: String(props.leaseSeconds),
            }
          : {}),
        // AWS_REGION is set by the Lambda runtime; common/handler.py reads it (defaults to eu-west-1).
      },
      // D-121: the project list is a bundled file, not an env var (Lambda env vars: 4 KB in total).
      bundledFiles: { 'allowed-projects.json': allowlistJson(props.allowedProjects) },
      schedule: props.schedule ?? Schedule.cron({ minute: '0', hour: '3' }),
      scheduleEnabled: props.scheduleEnabled ?? true,
      knowledgeBaseId: props.knowledgeBaseId,
      opsTopic: props.opsTopic,
      alarmDescription: 'GitLab export failed',
    });
    this.fn = fn;

    // Least-privilege grants DISTINCT to this exporter. Object access is scoped to the two prefixes
    // ingestion owns: the corpus content under gitlab/ and the sync state under ingestion-state/ -
    // not the whole bucket. ListBucket stays bucket-wide: the grant helper adds no s3:prefix condition.
    props.corpusBucket.grantReadWrite(this.fn, 'gitlab/*'); // write/delete .md + sidecars
    props.corpusBucket.grantReadWrite(this.fn, 'ingestion-state/*'); // read/write the sync state
    props.exactTable.grantWriteData(this.fn); // PutItem/DeleteItem for exact-lookup rows
    props.gitlabTokenSecret.grantRead(this.fn);
    // The source-ownership lease (D-28) - one shared definition, see grantSourceLease.
    if (props.controlTable) {
      grantSourceLease(this.fn, props.controlTable, 'gitlab');
    }
    if (props.opsTopic) {
      addQuarantineAlarm(this, this.fn, props.opsTopic, 'gitlab');
      addStaleProjectAlarm(this, this.fn, props.opsTopic, 'gitlab');
      addBudgetStopAlarm(this, this.fn, props.opsTopic, 'gitlab');
    }

  }
}
