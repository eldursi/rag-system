// One bounded removed-scope cleanup Lambda, scoped to its own source.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Duration, Stack } from 'aws-cdk-lib';
import { DISABLE_ASSET_STAGING_CONTEXT } from 'aws-cdk-lib/cx-api';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Code, Function as LambdaFunction, Runtime } from 'aws-cdk-lib/aws-lambda';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { allowlistJson } from './python-export-lambda.js';
import type { SyncSource } from './sync-timing.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export interface CleanupSourceProps {
  readonly source: SyncSource;
  readonly allowlist: readonly string[];
  readonly corpusBucket: IBucket;
  readonly controlTable: ITable;
  readonly exactTable?: ITable;
}

export class CleanupSource extends Construct {
  readonly fn: LambdaFunction;

  constructor(scope: Construct, id: string, props: CleanupSourceProps) {
    super(scope, id);
    const dir = mkdtempSync(join(tmpdir(), 'rag-cleanup-asset-'));
    const stagingDisabled = Boolean(Stack.of(this).node.tryGetContext(DISABLE_ASSET_STAGING_CONTEXT));
    try {
      for (const part of ['common', 'cleanup_removed_scopes']) {
        cpSync(join(ROOT, 'ingestion', part), join(dir, part), {
          recursive: true, filter: (path) => basename(path) !== '__pycache__',
        });
      }
      const allowlistName = props.source === 'gitlab' ? 'allowed-projects.json' : 'allowed-spaces.json';
      writeFileSync(join(dir, allowlistName), allowlistJson(props.allowlist), 'utf8');
      writeFileSync(join(dir, 'document-metadata.contract.json'), readFileSync(join(ROOT, 'contracts', 'document-metadata.contract.json')));
      this.fn = new LambdaFunction(this, 'Fn', {
        runtime: Runtime.PYTHON_3_14,
        handler: 'cleanup_removed_scopes.handler.lambda_handler',
        code: Code.fromAsset(dir),
        timeout: Duration.seconds(900),
        memorySize: 512,
        logGroup: opsLogGroup(this, 'Logs'),
        environment: {
          SOURCE_NAME: props.source,
          S3_BUCKET: props.corpusBucket.bucketName,
          CONTROL_TABLE_NAME: props.controlTable.tableName,
          ...(props.exactTable ? { EXACT_TABLE_NAME: props.exactTable.tableName } : {}),
        },
      });
    } finally {
      if (!stagingDisabled) rmSync(dir, { recursive: true, force: true });
    }
    const scopePrefix = `ingestion-state/${props.source}/scopes/`;
    this.fn.addToRolePolicy(new PolicyStatement({
      actions: ['s3:ListBucket'], resources: [props.corpusBucket.bucketArn],
      conditions: { StringLike: { 's3:prefix': [`${scopePrefix}*`] } },
    }));
    this.fn.addToRolePolicy(new PolicyStatement({
      actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
      resources: [props.corpusBucket.arnForObjects(`${scopePrefix}*`)],
    }));
    this.fn.addToRolePolicy(new PolicyStatement({
      actions: ['s3:DeleteObject'], resources: [props.corpusBucket.arnForObjects(`${props.source}/*`),
        props.corpusBucket.arnForObjects(`ingestion-state/${props.source}/listings/*`)],
    }));
    this.fn.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:GetItem'], resources: [props.controlTable.tableArn],
      conditions: {
        'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': [`lock#${props.source}`] },
        Null: { 'dynamodb:LeadingKeys': 'false' },
      },
    }));
    if (props.exactTable) this.fn.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:DeleteItem'], resources: [props.exactTable.tableArn],
    }));
  }
}
