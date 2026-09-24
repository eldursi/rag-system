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
import { Schedule } from 'aws-cdk-lib/aws-events';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Duration } from 'aws-cdk-lib';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { addPythonExportLambda } from './python-export-lambda.js';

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
  // OFF - otherwise the nightly run is guaranteed to fail (no projects) and fill the DLQ.
  readonly scheduleEnabled?: boolean;
  // false → the Step Functions sync workflow owns StartIngestionJob (TRIGGER_INGESTION=false);
  // the Lambda only writes evidence. Default true (self-triggering, the pre-workflow behavior).
  readonly triggerIngestion?: boolean;
  // Ops-alerts topic (design Part 4). When provided, a DLQ-not-empty alarm publishes here - a
  // message in the DLQ means a nightly export failed and indexing silently stopped. Omitted by the
  // legacy RagStack (being retired), so no alarm is created there.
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

export class IngestionConstruct extends Construct {
  readonly fn: LambdaFunction;

  constructor(scope: Construct, id: string, props: IngestionConstructProps) {
    super(scope, id);

    // Shared bundle (DLQ + Lambda-from-asset + opsLogGroup + nightly schedule + DLQ alarm +
    // StartIngestionJob grant) - construct IDs ('IngestionDlq', 'ExportFn') match this
    // construct's pre-refactor IDs exactly so logical IDs (and the stateful DLQ/log group) don't
    // move.
    const { fn } = addPythonExportLambda(this, {
      dlqId: 'IngestionDlq',
      fnId: 'ExportFn',
      handler: 'gitlab_export.handler.lambda_handler',
      timeout: Duration.minutes(10),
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
        SOURCE_NAME: 'gitlab',
        ...(props.controlTable
          ? {
              CONTROL_TABLE_NAME: props.controlTable.tableName,
              SOURCE_LEASE_SECONDS: String(props.leaseSeconds),
            }
          : {}),
        // AWS_REGION is set by the Lambda runtime; config.py reads it (defaults to eu-west-1).
      },
      schedule: props.schedule ?? Schedule.cron({ minute: '0', hour: '3' }),
      scheduleEnabled: props.scheduleEnabled ?? true,
      knowledgeBaseId: props.knowledgeBaseId,
      opsTopic: props.opsTopic,
      alarmDescription: 'GitLab export failed - messages in the ingestion DLQ',
    });
    this.fn = fn;

    // Least-privilege grants DISTINCT to this exporter. Scope object access to the two prefixes
    // ingestion owns (Codex Medium): the corpus content under gitlab/ and the manifest under
    // ingestion-state/ - not the whole bucket. (ListBucket stays bucket-wide via the grant
    // helper; tighten with an s3:prefix condition at the least-privilege DoD pass.)
    props.corpusBucket.grantReadWrite(this.fn, 'gitlab/*'); // write/delete .md + sidecars
    props.corpusBucket.grantReadWrite(this.fn, 'ingestion-state/*'); // read/write the SHA manifest
    props.exactTable.grantWriteData(this.fn); // PutItem/DeleteItem for exact-lookup rows
    props.gitlabTokenSecret.grantRead(this.fn);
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
            'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': [`lock#gitlab`] },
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
