// Fitness: the sync machines and their alarms, incl. independent sources (D-94, D-98; design 69
// v5.3 section 9, slice 69e).
// Fitness test file (author-owned): locks the ingestion-sync ALARM backstop.
// Changed on purpose in slice 69e (D-133): ExportAll and IngestAll replace the old sync machine,
// EventBridge Scheduler replaces the 2 rules, the D-96 budget-stop alarms are gone and each
// exporter gets a Duration alarm (D23).
//
// Why this file exists: an unnoticed sync failure leaves /query answering from an ageing index with
// nobody paged. Since D-75 a stale index answers and is flagged `stale` instead of refusing, so these
// alarms are the only signal ops gets:
//
//   1. Exporter failures alarm on the Lambda `Errors` metric, which counts every failed invocation.
//      The exporter DLQs receive asynchronous failures only, and nothing invokes an exporter
//      asynchronously.
//   2. `metricFailed()` is ExecutionsFailed ONLY. A machine timeout (24 h, not catchable in-machine)
//      and an abort are separate metrics, so each machine alarms all 3.
//   3. An INCOMPLETE export SUCCEEDS, so ExecutionsFailed stays at zero through exactly the failure
//      that withholds the watermark. IngestAll publishes a heartbeat metric after the commit only,
//      and the freshness alarm is SUM < 1 over a window DERIVED from the cadence, with
//      TreatMissingData=BREACHING.
//   4. If EventBridge Scheduler cannot start ExportAll, no execution exists to fail. The schedule's
//      DLQ is the only signal, so it is alarmed.
//   5. No in-Lambda time budget (D5): the exporter `Duration` alarm at 80 % of the timeout is the only
//      early warning before a batch times out (D23).
//
// Every assertion here reads the SYNTHESIZED CloudFormation, not the CDK call, because the trap in
// `ops-alarm.ts` is precisely that it defaults treatMissingData to NOT_BREACHING.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { FRESHNESS_ALARM_WINDOW_HOURS, SYNC_TIMING } from '../../infra/constructs/sync-timing.js';
import { definitions, simulate, type AslDefinition } from '../support/asl-simulator.js';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';

// Both exporters configured => both machines exist, each with 2 sources.
const t = Template.fromStack(buildIngestionStack(
  new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } }), false));

interface AlarmProps {
  Namespace?: string;
  MetricName?: string;
  Dimensions?: { Name: string; Value: unknown }[];
  Period?: number;
  EvaluationPeriods?: number;
  Statistic?: string;
  Threshold?: number;
  ComparisonOperator?: string;
  TreatMissingData?: string;
  AlarmDescription?: string;
  AlarmActions?: unknown[];
}

function alarms(): AlarmProps[] {
  return Object.values(t.findResources('AWS::CloudWatch::Alarm')).map((r) => r.Properties as AlarmProps);
}

function machine(prefix: 'ExportAll' | 'IngestAll'): AslDefinition {
  const found = Object.entries(definitions(t)).filter(([id]) => id.startsWith(prefix));
  expect(found.length, `exactly one ${prefix} machine`).toBe(1);
  return found[0]![1];
}

const EXPORT = { exportComplete: true, snapshotCapturedAt: '2026-11-19T03:00:04Z', quarantined: 0, stale: 0 };
const INGEST_INPUT = { version: 2, sources: ['gitlab', 'confluence'].map((source) => ({ source, outcome: 'ok', export: EXPORT })) };

// IngestAll with green tasks; `failJob` makes that source's job end FAILED.
function ingest(failJob?: string) {
  return simulate(machine('IngestAll'), ({ state }) => {
    if (state.startsWith('AddLock-')) return { acquired: true };
    if (state.startsWith('StartIngestionJob-')) return { IngestionJob: { IngestionJobId: 'job-1' } };
    if (state.startsWith('GetIngestionJob-')) {
      return { IngestionJob: { Status: state === `GetIngestionJob-${failJob}` ? 'FAILED' : 'COMPLETE', Statistics: { NumberOfDocumentsFailed: 0 } } };
    }
    return {};
  }, { input: INGEST_INPUT });
}

describe('fitness: ingestion sync alarms are the only ops signal for a stale index', () => {
  it('alarms export Lambda Errors, not a DLQ no synchronous invoke can reach', () => {
    const lambdaErrorAlarms = alarms().filter((a) => a.Namespace === 'AWS/Lambda' && a.MetricName === 'Errors');
    expect(lambdaErrorAlarms.length, 'both exporters must alarm on Lambda Errors').toBe(2);
    for (const a of lambdaErrorAlarms) {
      expect(a.Statistic).toBe('Sum');
      expect(a.Threshold).toBe(1);
      expect(a.AlarmActions && a.AlarmActions.length > 0, 'export error alarm has no SNS action').toBe(true);
    }
    // The ONE queue-depth alarm is the schedule DLQ (assertion 4), which EventBridge Scheduler writes.
    const queueDepthAlarms = alarms().filter((a) => a.Namespace === 'AWS/SQS');
    expect(queueDepthAlarms.length, 'only the schedule DLQ may carry a depth alarm').toBe(1);
    expect(queueDepthAlarms[0]!.AlarmDescription).toMatch(/Scheduler/);
  });

  it('alarms ExecutionsFailed, ExecutionsTimedOut and ExecutionsAborted on each machine', () => {
    const stateAlarms = alarms().filter((a) => a.Namespace === 'AWS/States');
    expect(stateAlarms).toHaveLength(6);
    const machines = new Set(stateAlarms.map((a) => JSON.stringify(a.Dimensions)));
    expect(machines.size, 'ExportAll and IngestAll').toBe(2);
    for (const dims of machines) {
      const metrics = stateAlarms.filter((a) => JSON.stringify(a.Dimensions) === dims).map((a) => a.MetricName).sort();
      expect(metrics).toEqual(['ExecutionsAborted', 'ExecutionsFailed', 'ExecutionsTimedOut']);
    }
    for (const a of stateAlarms) expect(a.AlarmActions && a.AlarmActions.length > 0, `${a.MetricName} alarm has no SNS action`).toBe(true);
  });

  // 3a. The watermark metric is published by IngestAll, after the commit ONLY.
  it('publishes the freshness metric on the verified-fresh path and nowhere else', () => {
    const { States } = machine('IngestAll');
    for (const source of ['gitlab', 'confluence']) {
      const publish = `PublishWatermark-${source}`;
      expect(Object.keys(States), `${publish} must exist`).toContain(publish);
      const choice = States[`ExportWasComplete?-${source}`]!;
      expect(choice.Choices!.map((c) => c.Next)).toEqual([`CommitSource-${source}`]);
      expect(choice.Default).toBe(`ReleaseLock-${source}`);
      expect(States[publish]!.Resource).toBe('arn:TOKEN:states:::aws-sdk:cloudwatch:putMetricData');
      expect(States[`CommitSource-${source}`]!.Next).toBe(publish);
      // D-70: the commit removed the hold in the same transaction as the watermark.
      expect(States[publish]!.Next).not.toMatch(/ReleaseLock/);
    }
    expect(Object.keys(States).filter((s) => s.startsWith('PublishWatermark-')).length).toBe(2);
    expect(JSON.stringify(machine('ExportAll'))).not.toContain('putMetricData');
    expect(JSON.stringify(t.findResources('AWS::IAM::Policy'))).toContain('cloudwatch:PutMetricData');
  });

  // 3b. The alarm that catches every silent cause, including a succeeded-but-incomplete run.
  it('alarms SUM < 1 over the derived freshness window with TreatMissingData BREACHING, per source', () => {
    for (const source of ['gitlab', 'confluence']) {
      const found = alarms().filter((a) => a.MetricName === 'SourceWatermarkUpdated' &&
        (a.Dimensions ?? []).some((d) => d.Name === 'Source' && d.Value === source));
      expect(found.length, `exactly one freshness alarm for ${source}`).toBe(1);
      const a = found[0]!;
      expect(a.Statistic).toBe('Sum');
      expect(a.Threshold).toBe(1);
      expect(a.ComparisonOperator).toBe('LessThanThreshold');
      expect(a.TreatMissingData, `${source} freshness alarm must treat missing data as BREACHING`).toBe('breaching');
      // Bound to the DERIVATION, not a literal; the bounds on that window are in sync-cadence.
      expect((a.Period ?? 0) * (a.EvaluationPeriods ?? 0)).toBe(FRESHNESS_ALARM_WINDOW_HOURS * 3600);
      expect(a.Period).toBeGreaterThanOrEqual(3600); // CloudWatch caps sub-hour periods at 1 day in total
      expect(a.AlarmActions && a.AlarmActions.length > 0, 'freshness alarm has no SNS action').toBe(true);
      expect(a.AlarmDescription).toMatch(/stale/i);
    }
  });

  // 4. The likeliest first-deploy failure: Scheduler cannot start ExportAll at all.
  it('gives the Scheduler target a DLQ, a retry policy, and an alarm on the DLQ', () => {
    const [schedule] = Object.values(t.findResources('AWS::Scheduler::Schedule')).map((r) => r.Properties);
    expect(schedule!.Target.RetryPolicy.MaximumRetryAttempts).toBe(2);
    const dlq = schedule!.Target.DeadLetterConfig.Arn;
    expect(dlq).toEqual({ 'Fn::GetAtt': [expect.stringMatching(/^ExportAllScheduleDlq/), 'Arn'] });
    // Scheduler sends to the DLQ with the schedule's execution role, so that role needs SendMessage.
    const roleId = schedule!.Target.RoleArn['Fn::GetAtt'][0];
    const rolePolicies = Object.values(t.findResources('AWS::IAM::Policy'))
      .filter((p) => JSON.stringify(p.Properties.Roles).includes(roleId));
    expect(JSON.stringify(rolePolicies)).toContain('sqs:SendMessage');
    const dlqAlarm = alarms().find((a) => a.Namespace === 'AWS/SQS' && a.MetricName === 'ApproximateNumberOfMessagesVisible');
    expect(dlqAlarm, 'schedule DLQ must be alarmed').toBeDefined();
    expect(dlqAlarm?.AlarmActions && dlqAlarm.AlarmActions.length > 0).toBe(true);
  });

  // 5. A quarantined document (not UTF-8, over 1 MB) succeeds the run, so no failure metric moves.
  it('alarms every quarantined document through a metric filter on each exporter log group', () => {
    expectLogEventAlarms('RAG_INGEST_QUARANTINE');
  });

  // 6. A project or space that cannot be listed is kept and marked stale, and the run still
  // completes (D-74, ticket 07), so no failure metric moves.
  it('alarms every stale project or space through a metric filter on each exporter log group', () => {
    expectLogEventAlarms('RAG_INGEST_PROJECT_STALE');
  });

  // 7. D23: no in-Lambda time budget, so the Duration Maximum at 80 % of the exporter timeout is the
  // only early warning. The D-96 budget-stop filters and alarms are gone with the budget (D5).
  it('alarms each exporter Duration at 80 % of its timeout; no budget-stop alarm remains', () => {
    const duration = alarms().filter((a) => a.Namespace === 'AWS/Lambda' && a.MetricName === 'Duration');
    expect(duration).toHaveLength(2);
    for (const a of duration) {
      expect(a.Statistic).toBe('Maximum');
      expect(a.Threshold).toBe(SYNC_TIMING.exporterLambdaTimeout.toMilliseconds() * 0.8);
      expect(a.Threshold).toBe(720_000);
      expect(a.ComparisonOperator).toBe('GreaterThanOrEqualToThreshold');
      expect(a.AlarmActions && a.AlarmActions.length > 0).toBe(true);
    }
    expect(JSON.stringify(t.toJSON())).not.toContain('RAG_INGEST_BUDGET_STOP');
  });

  // 8. D-98: a failed source must not starve the next one. IngestAll ends that source's failure path
  // (NotifyFailure -> ReleaseLockOnFailure -> Failed) and runs the next; the execution fails only
  // after every source ran, so ExecutionsFailed still pages and Confluence still refreshes.
  it('runs the Confluence ingest after a GitLab failure, then fails the execution (D-98)', () => {
    const { visited, end } = ingest('gitlab');
    expect(visited).toEqual(expect.arrayContaining([
      'NotifyFailure-gitlab', 'ReleaseLockOnFailure-gitlab', 'Failed-gitlab',
      'StartIngestionJob-confluence', 'CommitSource-confluence', 'PublishWatermark-confluence',
    ]));
    expect(visited).not.toContain('CommitSource-gitlab');
    expect(end).toEqual({ state: 'IngestAllFailed', type: 'Fail' });
  });

  it('ends an all-green ingest in Succeed (D-98)', () => {
    const { visited, end } = ingest();
    for (const s of ['gitlab', 'confluence']) expect(visited).toContain(`PublishWatermark-${s}`);
    expect(visited.filter((s) => s.startsWith('NotifyFailure-'))).toEqual([]);
    expect(end).toEqual({ state: 'IngestAllSucceeded', type: 'Succeed' });
  });
});

function expectLogEventAlarms(event: string): void {
  const filters = Object.values(t.findResources('AWS::Logs::MetricFilter'))
    .map((r) => r.Properties as {
      FilterPattern: string;
      MetricTransformations: { MetricNamespace: string; MetricName: string; MetricValue: string }[];
    })
    .filter((f) => f.FilterPattern.includes(event));
  expect(filters.length, `gitlab + confluence exporters each need a ${event} filter`).toBe(2);
  for (const f of filters) {
    const [m] = f.MetricTransformations;
    expect(m!.MetricValue).toBe('1');
    const alarm = alarms().find((a) => a.Namespace === m!.MetricNamespace && a.MetricName === m!.MetricName);
    expect(alarm, `no alarm on ${m!.MetricName}`).toBeDefined();
    expect(alarm?.Statistic).toBe('Sum');
    expect(alarm?.Threshold).toBe(1);
    expect(alarm?.AlarmActions && alarm.AlarmActions.length > 0, `${m!.MetricName} alarm has no SNS action`).toBe(true);
  }
}
