// The shared exporter Lambda behind SourceExportConstruct (source-export-construct.ts): a PYTHON_3_14
// Lambda from the `ingestion/` asset with reserved concurrency 1, a bounded-retention log group, and
// ops alarms on its `Errors`, its `Duration` at 80 % of the timeout, and 2 logged events (held-back document,
// stale scope). The sync machines invoke it synchronously; it starts no KB job and has no DLQ.
// These are helper functions, not an L3 construct: a child construct would add a construct-path
// segment, change every nested logical ID and replace the stateful log group. Callers pass their own
// `this` as `scope`.
import { Duration, Stack } from 'aws-cdk-lib';
import { Runtime, Code, Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { logEventAlarm, opsAlarm } from './ops-alarm.js';
import { EXPORTER_DURATION_ALARM, SYNC_TIMING, type SyncSource } from './sync-timing.js';
import { DISABLE_ASSET_STAGING_CONTEXT } from 'aws-cdk-lib/cx-api';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join } from 'node:path';

const ASSET = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'ingestion');
// The sync protocol contract ships in every exporter package root, byte for byte, so
// ingestion/common/protocol.py reads the same plan numbers as sync-timing.ts.
const SYNC_PROTOCOL_FILE = 'sync-protocol.contract.json';
const SYNC_PROTOCOL_TEXT = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'contracts', SYNC_PROTOCOL_FILE), 'utf8');
const SKIPPED_DIRS = ['__pycache__', '.venv', '.pytest_cache'];
const ASSET_EXCLUDE = ['tests', '**/__pycache__', '*.md', 'requirements.txt', '.venv', '.pytest_cache'];

export interface PythonExportLambdaProps {
  // The construct ID of the function; it fixes the logical IDs of the function and its log group.
  readonly fnId: string;
  readonly handler: string;
  readonly environment: Record<string, string>;
  // Files written into the deployment package root at synth time, as { file name: text }. Lambda env
  // vars hold 4 KB in total, so a long allowlist ships here, not in `environment` (D-121). The file
  // content is part of the asset hash: a changed list changes the code and redeploys.
  readonly bundledFiles?: Readonly<Record<string, string>>;
  readonly opsTopic: ITopic;
  // What stopped working, e.g. "GitLab export failed". The helper appends how the alarm fires.
  readonly alarmDescription: string;
}

export interface PythonExportLambdaResult {
  readonly fn: LambdaFunction;
}

const EXPORT_MEMORY_MB = 512;
// The Lambda maximum. No in-Lambda time budget: a batch is half this long by plan, saves every 200
// documents, and the Duration alarm warns at 80 %. The source lock stays at least 10 times this
// (tests/architecture/stack-ownership.architecture.test.ts).
const EXPORT_TIMEOUT = SYNC_TIMING.exporterLambdaTimeout;

// Copies `ingestion/` to a fresh temp folder and writes the bundled files beside `common/`, so the
// Lambda finds them at /var/task. The temp folder is the asset source; ASSET_EXCLUDE applies to it.
function stageAsset(bundledFiles: Readonly<Record<string, string>>): string {
  const dir = mkdtempSync(join(tmpdir(), 'rag-export-asset-'));
  cpSync(ASSET, dir, {
    recursive: true,
    filter: (source) => !SKIPPED_DIRS.includes(basename(source)),
  });
  for (const [name, text] of Object.entries(bundledFiles)) writeFileSync(join(dir, name), text, 'utf8');
  return dir;
}

// The JSON text of an allowlist file. Blank and repeated entries are dropped (first position wins).
// Always an array: the Python loader (ingestion/common/allowlist.py) is the trust boundary that
// refuses an empty or malformed file at cold start.
export function allowlistJson(entries: readonly string[]): string {
  return JSON.stringify([...new Set(entries.map((e) => e.trim()).filter((e) => e.length > 0))]);
}

export function addPythonExportLambda(scope: Construct, props: PythonExportLambdaProps): PythonExportLambdaResult {
  const stack = Stack.of(scope);

  // CDK copies the asset into the cloud assembly inside the Function constructor below (AssetStaging
  // hashes and copies synchronously), so the temp folder is dead right after it. With staging
  // disabled CDK uses the source path itself, so the folder must stay for that run.
  const stagedDir = stageAsset({ [SYNC_PROTOCOL_FILE]: SYNC_PROTOCOL_TEXT, ...props.bundledFiles });
  const stagingDisabled = Boolean(stack.node.tryGetContext(DISABLE_ASSET_STAGING_CONTEXT));

  // Stdlib-only handlers → zip the source as-is, no pip/Docker bundling. The folder is removed in
  // `finally`, so a failure while CDK stages the asset does not leave it behind either.
  let fn: LambdaFunction;
  try {
    fn = new LambdaFunction(scope, props.fnId, {
      runtime: Runtime.PYTHON_3_14,
      code: Code.fromAsset(stagedDir, { exclude: ASSET_EXCLUDE }),
      handler: props.handler,
      timeout: EXPORT_TIMEOUT,
      memorySize: EXPORT_MEMORY_MB,
      // A 2nd call while 1 runs is refused (Lambda.TooManyRequestsException) and never runs, so the
      // machines can retry it safely and a release waits for a running batch.
      reservedConcurrentExecutions: 1,
      logGroup: opsLogGroup(scope, `${props.fnId}Logs`), // bounded retention
      environment: props.environment,
    });
  } finally {
    if (!stagingDisabled) rmSync(stagedDir, { recursive: true, force: true });
  }

  // A failed export call means the corpus stopped updating. `Errors` counts every failed invocation
  // of the synchronous Step Functions `LambdaInvoke`. `Duration` Maximum at 80 % of the timeout is
  // the only warning before a batch times out.
  opsAlarm(scope, 'ExportErrorsAlarm', {
    topic: props.opsTopic,
    metric: fn.metricErrors({ period: Duration.minutes(5), statistic: 'Sum' }),
    threshold: 1,
    alarmDescription: `${props.alarmDescription} - the export Lambda reported invocation errors`,
  });
  opsAlarm(scope, 'ExportDurationAlarm', {
    topic: props.opsTopic,
    metric: fn.metricDuration({ period: Duration.minutes(5), statistic: 'Maximum' }),
    threshold: EXPORTER_DURATION_ALARM.toMilliseconds(),
    alarmDescription: `${props.alarmDescription.replace(' failed', '')} call ran over ${EXPORTER_DURATION_ALARM.toSeconds()} s, 80 % of its timeout - the batch may time out next (design 69 D23)`,
  });

  return { fn };
}


// The engine logs 1 line per event (ingestion/common/engine.py) without failing the run, so neither
// the Errors alarm nor the freshness alarm moves: these filters count the lines and page ops.
// RAG_INGEST_HELD_BACK: a document was skipped (not UTF-8, over 1 MB). RAG_INGEST_PROJECT_STALE: a
// GitLab project or Confluence space could not be listed after retries; its documents are kept.
export function addLogEventAlarms(scope: Construct, fn: LambdaFunction, opsTopic: ITopic, source: SyncSource): void {
  const common = { topic: opsTopic, logGroup: fn.logGroup, metricNamespace: 'RagIngestion', period: Duration.minutes(5) };
  logEventAlarm(scope, 'HeldBack', {
    ...common,
    event: 'RAG_INGEST_HELD_BACK',
    metricName: `HeldBackDocuments-${source}`,
    alarmDescription: `${source} export held back a document - see RAG_INGEST_HELD_BACK in its log`,
  });
  logEventAlarm(scope, 'StaleProject', {
    ...common,
    event: 'RAG_INGEST_PROJECT_STALE',
    metricName: `StaleProjects-${source}`,
    alarmDescription: `${source} export could not read a project or space - see RAG_INGEST_PROJECT_STALE in its log for which`,
  });
}

// grantSourceLock: each exporter gets only its OWN lock, `lock#<source>` (acquire, release), and may read
// its own last complete sync, `source#<source>` (the stale-scope record, D-74). It cannot write the last
// complete sync: only sync_ingest commits (ADR-0022). Never a `lock#*` wildcard, never the whole control
// table: it also holds the Owner's removal `pause` item and the other source's record.
export function grantSourceLock(
  fn: LambdaFunction,
  controlTable: ITable,
  source: SyncSource,
): void {
  // ForAllValues is TRUE for a request with no LeadingKeys at all. The actions always carry keys; the
  // Null condition keeps the grant closed if a key-less action (Scan, PartiQL) is ever added.
  const keys = (leading: string[]) => ({
    'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': leading },
    Null: { 'dynamodb:LeadingKeys': 'false' },
  });
  fn.addToRolePolicy(new PolicyStatement({
    actions: ['dynamodb:PutItem', 'dynamodb:DeleteItem'], resources: [controlTable.tableArn], conditions: keys([`lock#${source}`]),
  }));
  fn.addToRolePolicy(new PolicyStatement({
    actions: ['dynamodb:GetItem'], resources: [controlTable.tableArn], conditions: keys([`lock#${source}`, `source#${source}`]),
  }));
}
