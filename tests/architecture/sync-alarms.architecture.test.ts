// Architecture test (D-94): the sync alarms are the only ops signal for a stale index, because a stale index
// answers and is flagged instead of refusing. An incomplete export succeeds, so freshness is alarmed
// as SUM < 1 with TreatMissingData BREACHING. Assertions read the synthesized template, because
// `ops-alarm.ts` defaults treatMissingData to NOT_BREACHING.
import { describe, it, expect } from 'vitest';
import { FRESHNESS_ALARM_WINDOW_HOURS, SYNC_TIMING } from '../../infra/constructs/sync-timing.js';
import { definitions, type AslDefinition } from '../support/asl-simulator.js';
import { synthIngestion } from '../support/synth.js';

// Both exporters configured => both machines exist, each with 2 sources.
const t = synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' });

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

function machine(prefix: 'ExportSource' | 'IngestSource'): AslDefinition {
  const found = Object.entries(definitions(t)).filter(([id]) => id.startsWith(prefix));
  expect(found.length, `exactly one ${prefix} machine`).toBe(1);
  return found[0]![1];
}

describe('architecture: ingestion sync alarms are the only ops signal for a stale index', () => {
  it('alarms export Lambda Errors, not a DLQ no synchronous invoke can reach', () => {
    const lambdaErrorAlarms = alarms().filter((a) => a.Namespace === 'AWS/Lambda' && a.MetricName === 'Errors');
    expect(lambdaErrorAlarms.length, 'both exporters must alarm on Lambda Errors').toBe(2);
    for (const a of lambdaErrorAlarms) {
      expect(a.Statistic).toBe('Sum');
      expect(a.Threshold).toBe(1);
      expect(a.AlarmActions && a.AlarmActions.length > 0, 'export error alarm has no SNS action').toBe(true);
    }
    // 2 queue-depth alarms are DLQs: the schedule DLQ (assertion 4), which EventBridge Scheduler writes,
    // and the ingestion request DLQ (ADR-0022). The 3rd SQS alarm is the request queue's age (consumer stopped).
    const queueDepthAlarms = alarms().filter((a) => a.Namespace === 'AWS/SQS' && a.MetricName === 'ApproximateNumberOfMessagesVisible');
    expect(queueDepthAlarms).toHaveLength(2);
    expect(alarms().filter((a) => a.Namespace === 'AWS/SQS' && a.MetricName === 'ApproximateAgeOfOldestMessage')
      .map((a) => a.Threshold)).toEqual([3600]);
    expect(queueDepthAlarms.map((a) => a.AlarmDescription)).toEqual(
      expect.arrayContaining([expect.stringMatching(/Scheduler/), expect.stringMatching(/sync DLQ/)]),
    );
  });

  // ADR-0022: every failure path emails the source and the error, so no ExecutionsFailed alarm (no 2nd email).
  it('alarms ExecutionsTimedOut and ExecutionsAborted on each machine', () => {
    const stateAlarms = alarms().filter((a) => a.Namespace === 'AWS/States');
    expect(stateAlarms).toHaveLength(4);
    const machines = new Set(stateAlarms.map((a) => JSON.stringify(a.Dimensions)));
    expect(machines.size, 'ExportSource and IngestSource').toBe(2);
    for (const dims of machines) {
      const metrics = stateAlarms.filter((a) => JSON.stringify(a.Dimensions) === dims).map((a) => a.MetricName).sort();
      expect(metrics).toEqual(['ExecutionsAborted', 'ExecutionsTimedOut']);
    }
    for (const a of stateAlarms) expect(a.AlarmActions && a.AlarmActions.length > 0, `${a.MetricName} alarm has no SNS action`).toBe(true);
  });

  // 3a. The last complete sync metric is published by sync_ingest `finish`, after the commit only (ADR-0022;
  // the order is tested in ingestion/tests/test_sync_ingest.py). No machine publishes it.
  it('publishes the freshness metric natively from IngestSource only, in its own namespace (spec 2.3)', () => {
    expect(JSON.stringify(machine('ExportSource'))).not.toContain('putMetricData');
    expect(JSON.stringify(machine('IngestSource'))).toContain('putMetricData');
    const grants = Object.entries(t.findResources('AWS::IAM::Policy'))
      .filter(([, p]) => JSON.stringify(p.Properties.PolicyDocument).includes('cloudwatch:PutMetricData'));
    expect(grants.map(([id]) => id)).toEqual([expect.stringMatching(/^IngestSourceMachineRole/)]);
    expect(JSON.stringify(grants[0]![1])).toContain('"cloudwatch:namespace":"RagIngestion/Sync"');
  });

  // 3b. The alarm that catches every silent cause, including a succeeded-but-incomplete run.
  it('alarms SUM < 1 over the derived freshness window with TreatMissingData BREACHING, per source', () => {
    for (const source of ['gitlab', 'confluence']) {
      const found = alarms().filter((a) => a.MetricName === 'LastCompleteSyncUpdated' &&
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

  // 4. The likeliest first-deploy failure: Scheduler cannot start ExportSource at all.
  it('gives each Scheduler target a DLQ, a retry policy, and an alarm on the DLQ', () => {
    const schedules = Object.values(t.findResources('AWS::Scheduler::Schedule')).map((r) => r.Properties);
    expect(schedules.length).toBeGreaterThan(0);
    const [schedule] = schedules;
    for (const s of schedules) {
      expect(s.Target.RetryPolicy.MaximumRetryAttempts).toBe(2);
      expect(s.Target.DeadLetterConfig.Arn).toEqual({ 'Fn::GetAtt': [expect.stringMatching(/^ExportSourceScheduleDlq/), 'Arn'] });
    }
    // Scheduler sends to the DLQ with the schedule's execution role, so that role needs SendMessage.
    const roleId = schedule!.Target.RoleArn['Fn::GetAtt'][0];
    const rolePolicies = Object.values(t.findResources('AWS::IAM::Policy'))
      .filter((p) => JSON.stringify(p.Properties.Roles).includes(roleId));
    expect(JSON.stringify(rolePolicies)).toContain('sqs:SendMessage');
    const dlqAlarm = alarms().find((a) => a.Namespace === 'AWS/SQS' && a.MetricName === 'ApproximateNumberOfMessagesVisible');
    expect(dlqAlarm, 'schedule DLQ must be alarmed').toBeDefined();
    expect(dlqAlarm?.AlarmActions && dlqAlarm.AlarmActions.length > 0).toBe(true);
  });

  // 5. A held-back document (not UTF-8, over 1 MB) succeeds the run, so no failure metric moves.
  it('alarms every held-back document through a metric filter on each exporter log group', () => {
    expectLogEventAlarms('RAG_INGEST_HELD_BACK');
  });

  // 6. A project or space that cannot be listed is kept and marked stale, and the run still
  // completes (D-74), so no failure metric moves.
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
