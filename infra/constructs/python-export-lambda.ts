// PythonExportLambda: the shared bundle behind the two Python export constructs
// (ingestion-construct.ts, confluence-ingestion-construct.ts) -
// a 14-day SQS DLQ, a PYTHON_3_14 Lambda built from the same `ingestion/` asset (same exclude
// list), a bounded-retention opsLogGroup, a nightly EventBridge Rule targeting the Lambda (with
// the DLQ wired for failed async invocations), the verbatim `bedrock:StartIngestionJob` grant, and
// an invocation-Errors ops alarm. Three copies of this bundle used to drift independently.
//
// The alarm used to watch DLQ DEPTH, and in RagIngestionStack that alarm could never fire. A
// Lambda `deadLetterQueue` receives ASYNCHRONOUS invocation failures only, and in that stack there
// is no asynchronous invoker: the Step Functions sync workflow invokes each exporter SYNCHRONOUSLY
// (`LambdaInvoke`), and both text exporters are created with `scheduleEnabled: false`, so the
// EventBridge rule that would invoke them asynchronously is DISABLED in every configuration. The
// queue therefore had no writer and the alarm read as coverage while being a dead resource.
// https://docs.aws.amazon.com/lambda/latest/dg/invocation-async.html
//
// The DLQ itself STAYS (it is still the correct destination the moment any async path exists - the
// legacy RagStack does enable these schedules - and the Lambda's DeadLetterConfig is locked by a
// fitness test). What changes is the alarm's metric: `Errors` counts a failed invocation whatever
// the invocation type, so the synchronous workflow path is finally covered. Alarms are stateless,
// so the accompanying construct-ID rename (DlqAlarm -> ExportErrorsAlarm) costs only a replacement
// - unlike the DLQ/log group, whose IDs this helper still pins byte-for-byte.
//
// Deliberately a plain helper FUNCTION, not an L3 Construct subclass (Codex High review, Commit
// 4): a child construct inserts a new construct-path segment, which changes every nested
// resource's CloudFormation logical ID - CloudFormation would then delete+recreate the DLQ and
// log group, both of which are STATEFUL (in-flight failed messages / log history). Calling this
// helper with the CALLER's OWN `this` as `scope`, and the SAME construct IDs the three
// constructs already used, keeps every logical ID byte-identical. Verified: `cdk synth`
// before/after this refactor shows zero logical-ID adds/deletes for the DLQs/Lambdas/log
// groups/rules/alarms it touches.
//
// Each construct's DISTINCT IAM (Confluence's Secrets Manager read) stays OUT of this
// helper - added by the caller after invoking it. The helper owns only what is shared by both.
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
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ASSET = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'ingestion');
const ASSET_EXCLUDE = ['tests', '**/__pycache__', '*.md', 'requirements.txt', '.venv', '.pytest_cache'];

export interface PythonExportLambdaProps {
  // Construct IDs - MUST match each caller's pre-refactor IDs exactly so logical IDs don't move.
  readonly dlqId: string;
  readonly fnId: string;
  readonly handler: string;
  readonly timeout: Duration;
  readonly memorySize?: number; // default 512 (all three today)
  readonly environment: Record<string, string>;
  readonly schedule: Schedule;
  readonly scheduleEnabled: boolean;
  readonly scheduleId?: string; // default 'NightlySchedule' (all three today)
  // Bedrock StartIngestionJob grant target (the KB this exporter's data source belongs to).
  readonly knowledgeBaseId: string;
  // Ops-alerts topic (design Part 4). When provided, an invocation-Errors alarm publishes here.
  readonly opsTopic?: ITopic;
  readonly alarmId?: string; // default 'ExportErrorsAlarm' (none of the three overrides it)
  // "<what stopped working> - <how we notice>". Only the SUBJECT (the text before the first
  // ' - ') is used: the three callers still spell the mechanism as "messages in the <x> DLQ",
  // which is no longer how this alarm fires, and those files are owned by another slice.
  readonly alarmDescription: string;
}

export interface PythonExportLambdaResult {
  readonly fn: LambdaFunction;
  readonly dlq: Queue;
}

export function addPythonExportLambda(scope: Construct, props: PythonExportLambdaProps): PythonExportLambdaResult {
  const stack = Stack.of(scope);

  // DLQ for failed async invocations - a failed nightly run lands here for inspection/retry
  // rather than vanishing.
  const dlq = new Queue(scope, props.dlqId, { retentionPeriod: Duration.days(14) });

  // Stdlib-only handlers → zip the source as-is, no pip/Docker bundling.
  const fn = new LambdaFunction(scope, props.fnId, {
    runtime: Runtime.PYTHON_3_14,
    code: Code.fromAsset(ASSET, { exclude: ASSET_EXCLUDE }),
    handler: props.handler,
    timeout: props.timeout,
    memorySize: props.memorySize ?? 512,
    deadLetterQueue: dlq,
    logGroup: opsLogGroup(scope, `${props.fnId}Logs`), // bounded retention (design Part 3)
    environment: props.environment,
  });

  fn.addToRolePolicy(
    new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['bedrock:StartIngestionJob'],
      resources: [
        stack.formatArn({ service: 'bedrock', resource: 'knowledge-base', resourceName: props.knowledgeBaseId }),
      ],
    }),
  );

  // Nightly schedule - created always, ENABLED only when the caller says so.
  new Rule(scope, props.scheduleId ?? 'NightlySchedule', {
    schedule: props.schedule,
    enabled: props.scheduleEnabled,
    targets: [new LambdaTarget(fn, { deadLetterQueue: dlq })],
  });

  // A failed export run = the corpus/index stopped updating. `Errors` is the one metric that moves
  // for BOTH invocation styles - the synchronous Step Functions `LambdaInvoke` that actually runs
  // this function today, and the asynchronous EventBridge schedule when it is enabled. DLQ depth
  // moves for neither in RagIngestionStack (see the file header).
  if (props.opsTopic) {
    opsAlarm(scope, props.alarmId ?? 'ExportErrorsAlarm', {
      topic: props.opsTopic,
      metric: fn.metricErrors({ period: Duration.minutes(5), statistic: 'Sum' }),
      threshold: 1,
      alarmDescription: `${props.alarmDescription.split(' - ')[0]} - the export Lambda reported invocation errors`,
    });
  }

  return { fn, dlq };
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

// grantSourceLease: the source-ownership lease (F4). Deliberately NOT part of
// addPythonExportLambda above - both exporters take a lease, and that helper owns only what both share. But this statement was duplicated verbatim
// in both text exporters, differing in a single token, and it has already drifted once: both copies
// carried an identical `lock#*` wildcard, so either exporter could take, forge or delete the OTHER
// source's lease - defeating across sources the mutual exclusion the lease provides within one.
// That fix had to land in two places. One definition now, and the `source` union makes a mistyped
// key a compile error rather than a grant on a lease row nobody holds.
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
