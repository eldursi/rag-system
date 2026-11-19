// PythonExportLambda: the shared bundle behind the two Python export constructs
// (ingestion-construct.ts, confluence-ingestion-construct.ts; two since D-71 deleted the third):
// a 14-day SQS DLQ, a PYTHON_3_14 Lambda from the `ingestion/` asset with reserved concurrency 1
// (design 69 D20), a bounded-retention log group, the `bedrock:StartIngestionJob` grant, and 2 ops
// alarms: the Lambda's `Errors` metric (not DLQ depth: the sync machines invoke the exporter
// synchronously, so no message reaches the DLQ, D-87) and its `Duration` at 80 % of the timeout (D23).
// Slice 69e (D-133) removed the exporter's own schedule rule (`NightlySchedule`) and the D-96
// budget-stop alarm.
// Must not become an L3 Construct: a child construct adds a construct-path segment, which changes
// every nested logical ID and replaces the stateful DLQ and log group. Callers pass their own
// `this` as `scope` and their pre-refactor construct IDs.
import { Duration, Stack } from 'aws-cdk-lib';
import { Runtime, Code, Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { FilterPattern, MetricFilter } from 'aws-cdk-lib/aws-logs';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';
import { EXPORTER_DURATION_ALARM, SYNC_TIMING } from './sync-timing.js';
import { DISABLE_ASSET_STAGING_CONTEXT } from 'aws-cdk-lib/cx-api';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join } from 'node:path';

const ASSET = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'ingestion');
// Design 69 (D-131): the sync protocol contract ships in every exporter package root, byte for byte,
// so ingestion/common/protocol.py reads the same plan numbers as sync-timing.ts.
const SYNC_PROTOCOL_FILE = 'sync-protocol.contract.json';
const SYNC_PROTOCOL_TEXT = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'contracts', SYNC_PROTOCOL_FILE), 'utf8');
const ASSET_EXCLUDE = ['tests', '**/__pycache__', '*.md', 'requirements.txt', '.venv', '.pytest_cache'];

export interface PythonExportLambdaProps {
  // Construct IDs - MUST match each caller's pre-refactor IDs exactly so logical IDs don't move.
  readonly dlqId: string;
  readonly fnId: string;
  readonly handler: string;
  readonly environment: Record<string, string>;
  // Files written into the deployment package root at synth time, as { file name: text } (D-121).
  // Lambda env vars are capped at 4 KB in total, so a long allowlist ships here, not in `environment`.
  // The file content is part of the asset hash: a changed list changes the code and redeploys.
  readonly bundledFiles?: Readonly<Record<string, string>>;
  // Bedrock StartIngestionJob grant target (the KB this exporter's data source belongs to).
  readonly knowledgeBaseId: string;
  // Ops-alerts topic (D-76). When provided, an invocation-Errors alarm publishes here.
  readonly opsTopic?: ITopic;
  // What stopped working, e.g. "GitLab export failed". The helper appends how the alarm fires.
  readonly alarmDescription: string;
}

export interface PythonExportLambdaResult {
  readonly fn: LambdaFunction;
}

// Both exporters have always run at 512 MB; no caller ever overrode it.
const EXPORT_MEMORY_MB = 512;
// The Lambda maximum. No in-Lambda time budget (design 69 D5): a batch is half this long by plan,
// saves every 200 documents, and the Duration alarm warns at 80 %. SOURCE_LEASE_SECONDS (SOURCE_LOCK,
// 24 h 30 min) stays at least 10 times this (tests/fitness/stack-ownership.fitness.test.ts).
// The value lives in SYNC_TIMING (sync-timing.ts), the one place for the sync numbers (design 69 v5.3).
const EXPORT_TIMEOUT = SYNC_TIMING.exporterLambdaTimeout;

// Copies `ingestion/` to a fresh temp folder and writes the bundled files beside `common/`, so the
// Lambda finds them at /var/task. The temp folder is the asset source; the same ASSET_EXCLUDE
// patterns then apply to it as before. Caches and virtual environments are skipped in the copy.
function stageAsset(bundledFiles: Readonly<Record<string, string>>): string {
  const dir = mkdtempSync(join(tmpdir(), 'rag-export-asset-'));
  cpSync(ASSET, dir, {
    recursive: true,
    filter: (source) => !['__pycache__', '.venv', '.pytest_cache'].includes(basename(source)),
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

  // DLQ for failed async invocations. Nothing invokes an exporter asynchronously since slice 69e
  // removed its own schedule; the queue is kept (a stateful resource; see D-133).
  const dlq = new Queue(scope, props.dlqId, { retentionPeriod: Duration.days(14) });

  // CDK copies the asset into the cloud assembly inside the Function constructor below (AssetStaging
  // hashes and copies synchronously), so the temp folder is dead right after it (M2, D-123). With
  // staging disabled CDK uses the source path itself, so the folder must stay for that run.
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
      // D20: a 2nd call while 1 runs is refused (Lambda.TooManyRequestsException) and never runs, so
      // the machines can retry it safely and a release waits for a running batch (design 69 section 3.4).
      reservedConcurrentExecutions: 1,
      deadLetterQueue: dlq,
      logGroup: opsLogGroup(scope, `${props.fnId}Logs`), // bounded retention
      environment: props.environment,
    });
  } finally {
    if (!stagingDisabled) rmSync(stagedDir, { recursive: true, force: true });
  }

  fn.addToRolePolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['bedrock:StartIngestionJob'],
      resources: [
        stack.formatArn({ service: 'bedrock', resource: 'knowledge-base', resourceName: props.knowledgeBaseId }),
      ],
    }),
  );

  // A failed export call = the corpus/index stopped updating. `Errors` counts every failed
  // invocation of the synchronous Step Functions `LambdaInvoke`; DLQ depth never moves (file header).
  // `Duration` Maximum at 80 % of the timeout is the only warning before a batch times out (D23).
  if (props.opsTopic) {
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
  }

  return { fn };
}


// addQuarantineAlarm (ticket 06, D-61): a document the engine quarantines (not UTF-8, over 1 MB)
// does not fail the run, so neither the Errors alarm above nor the freshness alarm moves. The
// engine writes one `RAG_INGEST_QUARANTINE` log line per quarantine (ingestion/common/engine.py,
// QUARANTINE_LOG_EVENT); this filter counts those lines and the alarm pages OpsAlerts. Both
// exporters run on the engine.
export function addQuarantineAlarm(
  scope: Construct,
  fn: LambdaFunction,
  opsTopic: ITopic,
  source: 'gitlab' | 'confluence',
): void {
  addLogEventAlarm(scope, fn, opsTopic, {
    id: 'Quarantine',
    event: 'RAG_INGEST_QUARANTINE',
    metricName: `QuarantinedDocuments-${source}`,
    alarmDescription: `${source} export quarantined a document - see RAG_INGEST_QUARANTINE in its log`,
  });
}

// addStaleProjectAlarm (ticket 07, D-74): a GitLab project or Confluence space that cannot be
// listed after retries keeps its documents and is marked stale, and the run still completes, so
// neither the Errors alarm nor the freshness alarm moves. The engine writes one
// `RAG_INGEST_PROJECT_STALE` line per stale project per run (STALE_LOG_EVENT), naming the project
// and its last good sync; this filter counts those lines and the alarm pages OpsAlerts.
export function addStaleProjectAlarm(
  scope: Construct,
  fn: LambdaFunction,
  opsTopic: ITopic,
  source: 'gitlab' | 'confluence',
): void {
  addLogEventAlarm(scope, fn, opsTopic, {
    id: 'StaleProject',
    event: 'RAG_INGEST_PROJECT_STALE',
    metricName: `StaleProjects-${source}`,
    alarmDescription: `${source} export could not read a project or space - see RAG_INGEST_PROJECT_STALE in its log for which`,
  });
}

// One metric filter that counts one structured log event, and an alarm on any occurrence.
function addLogEventAlarm(
  scope: Construct,
  fn: LambdaFunction,
  opsTopic: ITopic,
  props: { id: string; event: string; metricName: string; alarmDescription: string },
): void {
  const filter = new MetricFilter(scope, `${props.id}Filter`, {
    logGroup: fn.logGroup,
    filterPattern: FilterPattern.literal(`"${props.event}"`),
    metricNamespace: 'RagIngestion',
    metricName: props.metricName,
    metricValue: '1',
  });
  opsAlarm(scope, `${props.id}Alarm`, {
    topic: opsTopic,
    metric: filter.metric({ statistic: 'Sum', period: Duration.minutes(5) }),
    threshold: 1,
    alarmDescription: props.alarmDescription,
  });
}

// grantSourceLease: the source-ownership lease (D-28, D-34). One definition for both exporters;
// the `source` union makes a mistyped key a compile error. Each exporter gets only its OWN
// source's keys, never a `lock#*` wildcard that would let it take or delete the other's lease.
//
// Scoped to this exporter's OWN source record - `lock#<source>` and, since D-70 (ticket 49),
// `source#<source>`, because the engine in this Lambda is the only writer of both (the commit puts
// the watermark and deletes the lease in one TransactWriteItems, which DynamoDB authorizes per
// action as PutItem and DeleteItem [VERIFY at first live run]). NOT the whole control table: it
// also holds the urgent-withdrawal `pause` item and the OTHER source's record. A blanket
// grantReadWriteData would let an exporter bug clear an operator's withdrawal pause.
export function grantSourceLease(
  fn: LambdaFunction,
  controlTable: ITable,
  source: 'gitlab' | 'confluence',
): void {
  fn.addToRolePolicy(
    new PolicyStatement({
      actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem'],
      resources: [controlTable.tableArn],
      conditions: {
        'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': [`lock#${source}`, `source#${source}`] },
        // ForAllValues evaluates TRUE when the request carries no values for the key at all, which
        // AWS explicitly warns about on an Allow. The three actions granted here always populate
        // LeadingKeys, so this is closed today - this makes it closed by construction if a key-less
        // operation (Scan, PartiQL) is ever added to the action list.
        Null: { 'dynamodb:LeadingKeys': 'false' },
      },
    }),
  );
}
