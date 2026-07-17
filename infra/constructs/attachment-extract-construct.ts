// AttachmentExtractConstruct: the nightly Bedrock Data Automation extraction Lambda (docs/10
// slice 2c). Reads captured binaries under confluence-attachments/, writes extracted text into
// the indexed confluence/ prefix, triggers the KB sync for that data source.
//
// [VERIFY at first live run — the BDA register items]: the bedrock-data-automation-runtime
// request/response shapes, the IAM action names, and whether the cross-region BDA profile is
// required in eu-west-1. Closed by default: without a bdaProfileArn the schedule stays OFF and
// the Lambda fails fast at cold start (never an invented ARN — working agreement).
import { Duration } from 'aws-cdk-lib';
import { Schedule } from 'aws-cdk-lib/aws-events';
import { PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { addPythonExportLambda } from './python-export-lambda.js';

export interface AttachmentExtractConstructProps {
  readonly corpusBucket: IBucket;
  readonly knowledgeBaseId: string;
  readonly dataSourceId: string; // the confluence/ data source — extracted text lands there
  // The BDA profile ARN, read from the console at first deploy. Optional at synth; without it
  // the schedule is disabled and the env var is omitted (cold-start KeyError = fail fast).
  readonly bdaProfileArn?: string;
  readonly bdaProjectArn?: string;
  readonly maxAttachmentsPerRun?: number;
  readonly schedule?: Schedule;
  // Ops-alerts topic (design Part 4): a DLQ-not-empty alarm publishes here. Omitted by RagStack.
  readonly opsTopic?: ITopic;
}

export class AttachmentExtractConstruct extends Construct {
  readonly fn: LambdaFunction;

  constructor(scope: Construct, id: string, props: AttachmentExtractConstructProps) {
    super(scope, id);

    // Shared bundle (DLQ + Lambda-from-asset + opsLogGroup + nightly schedule + DLQ alarm +
    // StartIngestionJob grant) — construct IDs ('ExtractDlq', 'ExtractFn') match this
    // construct's pre-refactor IDs exactly so logical IDs (and the stateful DLQ/log group) don't
    // move.
    const { fn } = addPythonExportLambda(this, {
      dlqId: 'ExtractDlq',
      fnId: 'ExtractFn',
      handler: 'attachment_extract.handler.lambda_handler',
      // BDA jobs are polled synchronously. Worst case (20 × 240s) exceeds any Lambda timeout —
      // the HANDLER passes the remaining-time guard into the core, which stops starting jobs
      // and checkpoints after each success, so a run simply defers the tail to the next night
      // (Codex 019f60c8 High #2). 15 min ≈ 3 worst-case jobs per night, more in practice.
      timeout: Duration.minutes(15),
      environment: {
        S3_BUCKET: props.corpusBucket.bucketName,
        KNOWLEDGE_BASE_ID: props.knowledgeBaseId,
        DATA_SOURCE_ID: props.dataSourceId,
        MAX_ATTACHMENTS_PER_RUN: String(props.maxAttachmentsPerRun ?? 20),
        ...(props.bdaProfileArn ? { BDA_PROFILE_ARN: props.bdaProfileArn } : {}),
        ...(props.bdaProjectArn ? { BDA_PROJECT_ARN: props.bdaProjectArn } : {}),
      },
      // Nightly at 04:00 UTC — after the Confluence export (03:30) so new captures are processed
      // the same night. Enabled only when a real BDA profile ARN is configured.
      schedule: props.schedule ?? Schedule.cron({ minute: '0', hour: '4' }),
      scheduleEnabled: Boolean(props.bdaProfileArn),
      knowledgeBaseId: props.knowledgeBaseId,
      opsTopic: props.opsTopic,
      alarmDescription: 'BDA attachment extraction failed — messages in the extract DLQ',
    });
    this.fn = fn;

    // The prefixes this job owns — narrowed to EXACTLY its outputs (Codex 019f60c8 Low #6): it
    // may write extracted attachment docs (confluence/<space>/attachments/...), its OWN manifest
    // object, and the BDA output area. It must NOT be able to touch page docs or other manifests.
    // Plus the BDA grants — both DISTINCT to this exporter.
    props.corpusBucket.grantRead(this.fn, 'confluence-attachments/*');
    props.corpusBucket.grantReadWrite(this.fn, 'confluence/*/attachments/*');
    props.corpusBucket.grantReadWrite(this.fn, 'ingestion-state/attachment-extract-manifest.json');
    props.corpusBucket.grantReadWrite(this.fn, 'bda-output/*');
    this.fn.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        // [VERIFY at first live run]: exact BDA action names + whether they support resource-level
        // scoping to the profile/project ARNs; tighten from '*' once the live deploy records them.
        actions: ['bedrock:InvokeDataAutomationAsync', 'bedrock:GetDataAutomationStatus'],
        resources: ['*'],
      }),
    );
  }
}
