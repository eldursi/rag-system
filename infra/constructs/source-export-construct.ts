// SourceExportConstruct: 1 export Lambda for 1 text source (the `ingestion/` package, the source's
// implementation on the shared engine, D-50). It writes employee-readable pages (ADR-0010) to the corpus
// bucket with SHA-gated writes and marks removals. The ExportSource machine invokes it with a sync
// scope call `{source, scope, owner}` (1 Map item); it has no schedule of its own and starts no KB job.
// The allowlist ships as a bundled file (D-121); `common/allowlist.py` refuses a missing or empty
// list at cold start, so an exporter with no approved scope refuses the request.
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { CleanupSource } from './cleanup-source-construct.js';
import { CONFLUENCE_PREFIX, CORPUS_PREFIX } from '../config.js';
import { addLogEventAlarms, addPythonExportLambda, allowlistJson, grantSourceLock } from './python-export-lambda.js';
import type { SourceExportSettings, SyncSource } from './sync-timing.js';

// The fixed facts of each source.
interface SourceExport {
  // Used in alarm descriptions.
  readonly label: string;
  readonly handler: string;
  // The allowlist file name the implementation reads (projects or spaces).
  readonly allowlistFile: string;
  // S3 keys this exporter may read and write: its corpus prefix and its own sync state (D-175).
  // Never the whole bucket and never the other source's state.
  readonly objectKeyPatterns: readonly string[];
}

export const SOURCE_EXPORTS: Readonly<Record<SyncSource, SourceExport>> = {
  gitlab: {
    label: 'GitLab',
    handler: 'gitlab_export.handler.lambda_handler',
    allowlistFile: 'allowed-projects.json',
    // The checkpoint folder is STATE_PREFIX in ingestion/gitlab_export/content.py.
    objectKeyPatterns: [`${CORPUS_PREFIX}*`, 'ingestion-state/gitlab/*'],
  },
  confluence: {
    label: 'Confluence',
    handler: 'confluence_export.handler.lambda_handler',
    allowlistFile: 'allowed-spaces.json',
    // The checkpoint folder is STATE_PREFIX in ingestion/confluence_export/content.py.
    objectKeyPatterns: [`${CONFLUENCE_PREFIX}*`, 'ingestion-state/confluence/*'],
  },
};

export interface SourceExportConstructProps {
  readonly source: SyncSource;
  // Source-specific env vars (base URL, secret ARN). The construct adds the shared ones.
  readonly environment: Readonly<Record<string, string>>;
  // The approved projects or spaces.
  readonly allowlist: readonly string[];
  readonly corpusBucket: IBucket;
  readonly secret: ISecret;
  readonly opsTopic: ITopic;
  // Holds the source lock. ExportSource takes it before the first exporter call; the exporter only reads
  // it, before its first write and at every checkpoint (`LockLost`).
  readonly controlTable: ITable;
  // The source lock length in seconds; it must outlive every machine timeout.
  readonly lockSeconds: number;
  // GitLab only: the exact-lookup table it writes identifier rows to.
  readonly exactTable?: ITable;
  // Rate, concurrency and round settings (spec 3.4).
  readonly settings: SourceExportSettings;
}

export class SourceExportConstruct extends Construct {
  readonly fn: LambdaFunction;
  readonly cleanupFn: LambdaFunction;

  constructor(scope: Construct, id: string, props: SourceExportConstructProps) {
    super(scope, id);
    const spec = SOURCE_EXPORTS[props.source];

    const { fn } = addPythonExportLambda(this, {
      fnId: 'ExportFn',
      handler: spec.handler,
      environment: {
        S3_BUCKET: props.corpusBucket.bucketName,
        ...(props.exactTable ? { EXACT_TABLE_NAME: props.exactTable.tableName } : {}),
        ...props.environment,
        SOURCE_NAME: props.source,
        CONTROL_TABLE_NAME: props.controlTable.tableName,
        SOURCE_LOCK_SECONDS: String(props.lockSeconds),
        REQUESTS_PER_MINUTE: String(props.settings.requestsPerMinute),
        CONCURRENCY: String(props.settings.concurrency),
      },
      reservedConcurrency: props.settings.concurrency,
      bundledFiles: { [spec.allowlistFile]: allowlistJson(props.allowlist) },
      opsTopic: props.opsTopic,
      alarmDescription: `${spec.label} export failed`,
    });
    this.fn = fn;
    this.cleanupFn = new CleanupSource(this, 'Cleanup', {
      source: props.source, allowlist: props.allowlist, corpusBucket: props.corpusBucket,
      controlTable: props.controlTable, exactTable: props.exactTable,
    }).fn;

    // ListBucket stays bucket-wide: the grant helper adds no s3:prefix condition.
    for (const pattern of spec.objectKeyPatterns) props.corpusBucket.grantReadWrite(fn, pattern);
    props.exactTable?.grantWriteData(fn); // PutItem/DeleteItem for exact-lookup rows
    props.secret.grantRead(fn);
    grantSourceLock(fn, props.controlTable, props.source);
    addLogEventAlarms(this, fn, props.opsTopic, props.source);
  }
}
