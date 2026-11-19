// PythonExportLambda: the shared bundle behind the two Python export constructs
// (ingestion-construct.ts, confluence-ingestion-construct.ts; two since D-71 deleted the third):
// a 14-day SQS DLQ, a PYTHON_3_14 Lambda from the `ingestion/` asset, a bounded-retention log group,
// an EventBridge rule (with the DLQ for async failures), the `bedrock:StartIngestionJob` grant, and
// an ops alarm on the Lambda's `Errors` metric, not on DLQ depth: the sync workflow invokes the
// exporter synchronously, so no message reaches the DLQ in RagIngestionStack (D-87).
// Must not become an L3 Construct: a child construct adds a construct-path segment, which changes
// every nested logical ID and replaces the stateful DLQ and log group. Callers pass their own
// `this` as `scope` and their pre-refactor construct IDs.
import { Duration, Stack } from 'aws-cdk-lib';
import { Runtime, Code, Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction as LambdaTarget } from 'aws-cdk-lib/aws-events-targets';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { FilterPattern, MetricFilter } from 'aws-cdk-lib/aws-logs';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';
import { SYNC_TIMING } from './sync-timing.js';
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
  readonly schedule: Schedule;
  readonly scheduleEnabled: boolean;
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
// D-96: the Lambda maximum (was 10 minutes). The engine starts no new scope with less than 90 s
// left (BUDGET_RESERVE_MS in ingestion/common/engine.py) and saves the state after each scope, so
// a corpus too large for 1 run resumes on the next run. SOURCE_LEASE_SECONDS (4 hours) stays at
// least 10 times this (tests/fitness/stack-ownership.fitness.test.ts).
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

  // DLQ for failed async invocations - a failed scheduled run lands here for inspection/retry
  // rather than vanishing.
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

  // The exporter's own schedule - created always, ENABLED only when the caller says so (only the
  // deleted legacy RagStack did, D-109). The ID stays 'NightlySchedule' so the logical ID does not move.
  new Rule(scope, 'NightlySchedule', {
    schedule: props.schedule,
    enabled: props.scheduleEnabled,
    targets: [new LambdaTarget(fn, { deadLetterQueue: dlq })],
  });

  // A failed export run = the corpus/index stopped updating. `Errors` is the one metric that moves
  // for BOTH invocation styles - the synchronous Step Functions `LambdaInvoke` that actually runs
  // this function today, and the asynchronous EventBridge schedule when it is enabled. DLQ depth
  // moves for neither in RagIngestionStack (see the file header).
  if (props.opsTopic) {
    opsAlarm(scope, 'ExportErrorsAlarm', {
      topic: props.opsTopic,
      metric: fn.metricErrors({ period: Duration.minutes(5), statistic: 'Sum' }),
      threshold: 1,
      alarmDescription: `${props.alarmDescription} - the export Lambda reported invocation errors`,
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

// addBudgetStopAlarm (D-96): a run that nears the Lambda timeout starts no new project or space and
// reports the export incomplete, so the workflow withholds the watermark and the next run resumes.
// The freshness alarm moves only hours later. The engine writes one `RAG_INGEST_BUDGET_STOP` line
// naming the scopes left (BUDGET_STOP_LOG_EVENT); this alarm tells the operator that the corpus is
// too large for 1 run. Repeated stops on unchanged scopes point at the per-scope fan-out (ticket 35).
export function addBudgetStopAlarm(
  scope: Construct,
  fn: LambdaFunction,
  opsTopic: ITopic,
  source: 'gitlab' | 'confluence',
): void {
  addLogEventAlarm(scope, fn, opsTopic, {
    id: 'BudgetStop',
    event: 'RAG_INGEST_BUDGET_STOP',
    metricName: `BudgetStops-${source}`,
    alarmDescription: `${source} export stopped before the Lambda timeout and left scopes for the next run - see RAG_INGEST_BUDGET_STOP in its log; the corpus is too large for 1 run (fan-out: ticket 35)`,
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
