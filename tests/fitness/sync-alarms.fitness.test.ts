// Fitness: the sync workflow and its alarms, incl. independent source branches (D-94, D-96, D-98).
// Fitness test file (author-owned): locks the ingestion-sync ALARM backstop.
//
// Why this file exists: an unnoticed sync failure leaves /query answering from an ageing index with
// nobody paged. Since D-75 a stale index answers and is flagged `stale` instead of refusing (the
// old 28-hour refusal, D-26, is gone), so these alarms are the only signal ops gets. Three of them
// could not fire before this slice:
//
//   1. The export DLQ alarms watched a queue nothing can write to. A Lambda `deadLetterQueue`
//      receives ASYNCHRONOUS invocation failures only; the Step Functions workflow invokes the
//      exporters SYNCHRONOUSLY (LambdaInvoke), and both exporters run with scheduleEnabled:false
//      so the EventBridge rule that would invoke them asynchronously is disabled in every
//      configuration. The alarm now watches the Lambda `Errors` metric, which counts every failed
//      invocation whatever the invocation type.
//   2. `metricFailed()` is ExecutionsFailed ONLY. ExecutionsTimedOut and ExecutionsAborted are
//      separate metrics, and a top-level Step Functions timeout is not catchable in-machine - so a
//      4-hour hang alerted nobody at all.
//   3. An INCOMPLETE export SUCCEEDS (NotifyIncomplete -> release -> Succeed), so ExecutionsFailed
//      stays at zero through exactly the failure that withholds the watermark. The watermark is a
//      DynamoDB item and a CloudWatch alarm cannot read an item, so the workflow now PUBLISHES a
//      custom metric on the markFresh success path only, and the alarm is SUM < 1 over a window
//      DERIVED from the sync cadence (see FRESHNESS_ALARM_WINDOW_HOURS)
//      with TreatMissingData=BREACHING. That covers timeout, abort, incomplete export, a failed
//      run, and "EventBridge never fired" alike.
//   4. The EventBridge SfnStateMachine target had no DLQ and no retry policy. AWS documents that
//      for errors from missing permissions or a missing target there are NO retry attempts and the
//      event goes straight to the target DLQ - the likeliest first-deploy failure, previously
//      invisible. https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-rule-dlq.html
//
// Every assertion here reads the SYNTHESIZED CloudFormation, not the CDK call, because the trap in
// `ops-alarm.ts` is precisely that it defaults treatMissingData to NOT_BREACHING: an alarm designed
// to catch a silent failure would itself fail silently if the override did not reach the template.
import { describe, it, expect } from 'vitest';
import { FRESHNESS_ALARM_WINDOW_HOURS } from '../../infra/constructs/sync-workflow-construct.js';
import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';

// Both exporters configured => the sync workflow exists and has two branches.
function syncedTemplate(): Template {
  const app = new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } });
  return Template.fromStack(buildIngestionStack(app, false));
}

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

function alarms(t: Template): AlarmProps[] {
  return Object.values(t.findResources('AWS::CloudWatch::Alarm')).map((r) => r.Properties as AlarmProps);
}

// The ASL definition is an Fn::Join of literal chunks and CloudFormation tokens. Substituting each
// token with a placeholder STRING yields valid JSON, so the state graph can be asserted structurally
// (which state flows to which) instead of by substring - a substring match would pass even if the
// metric publish were wired onto the incomplete-export path.
function stateMachineDefinition(t: Template): { StartAt?: unknown; States: Record<string, Record<string, unknown>> } {
  const machines = Object.values(t.findResources('AWS::StepFunctions::StateMachine'));
  expect(machines.length, 'expected exactly one sync state machine').toBe(1);
  const def = (machines[0].Properties as { DefinitionString: unknown }).DefinitionString;
  const parts = (def as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
  const json = parts.map((p) => (typeof p === 'string' ? p : 'TOKEN')).join('');
  return JSON.parse(json) as { States: Record<string, Record<string, unknown>> };
}

// D-98: a small interpreter for the synthesized ASL. It follows Next, Choice and Catch with mocked
// task results, so the test asserts the path an execution takes, not only which states exist.
// Every task succeeds with a green result unless it is `failTask`, which raises and takes Catch[0].
type Asl = Record<string, unknown> & {
  Type: string; Next?: string; End?: boolean; Default?: string; ResultPath?: string | null;
  Result?: unknown; Catch?: { Next: string; ResultPath?: string | null }[]; Choices?: Rule[];
};
type Rule = Record<string, unknown> & { Next?: string; Variable?: string; And?: Rule[]; Or?: Rule[] };

function readPath(data: unknown, path: string): unknown {
  let cur = data;
  for (const key of path.replace(/^\$\.?/, '').split('.').filter(Boolean)) {
    if (cur === null || typeof cur !== 'object' || !(key in cur)) return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

function writePath(data: Record<string, unknown>, path: string | null | undefined, value: unknown): Record<string, unknown> {
  if (path === null) return data;
  if (path === undefined || path === '$') return value as Record<string, unknown>;
  const keys = path.replace(/^\$\./, '').split('.');
  const out = structuredClone(data);
  let cur = out;
  for (const k of keys.slice(0, -1)) cur = (cur[k] ??= {}) as Record<string, unknown>;
  cur[keys[keys.length - 1]!] = value;
  return out;
}

function matches(rule: Rule, data: unknown): boolean {
  if (rule.And) return rule.And.every((r) => matches(r, data));
  if (rule.Or) return rule.Or.some((r) => matches(r, data));
  const v = readPath(data, rule.Variable!);
  if ('IsPresent' in rule) return (v !== undefined) === rule.IsPresent;
  // Step Functions raises States.Runtime on a comparison against a missing path; so does this.
  if (v === undefined) throw new Error(`Choice reads missing path ${rule.Variable}`);
  if ('BooleanEquals' in rule) return v === rule.BooleanEquals;
  if ('StringEquals' in rule) return v === rule.StringEquals;
  if ('NumericEquals' in rule) return v === rule.NumericEquals;
  throw new Error(`unsupported Choice rule ${JSON.stringify(rule)}`);
}

function greenResult(state: string): unknown {
  if (state.startsWith('Export-')) return { exportComplete: true, sourceLocked: false };
  if (state.startsWith('StartIngestionJob-')) return { JobId: 'job-1' };
  if (state.startsWith('GetIngestionJob-')) return { Job: { Status: 'COMPLETE', Statistics: { NumberOfDocumentsFailed: 0 } } };
  return {};
}

function walk(
  def: { States: Record<string, Record<string, unknown>>; StartAt?: unknown },
  opts: { failTask?: string },
): { visited: string[]; end: { state: string; type: string } } {
  const states = def.States as Record<string, Asl>;
  let name = def.StartAt as string;
  let data: Record<string, unknown> = {};
  const visited: string[] = [];
  for (let step = 0; step < 200; step++) {
    visited.push(name);
    const s = states[name]!;
    if (s.Type === 'Succeed' || s.Type === 'Fail') return { visited, end: { state: name, type: s.Type } };
    if (s.Type === 'Choice') {
      name = s.Choices!.find((r) => matches(r, data))?.Next ?? s.Default!;
      continue;
    }
    if (s.Type === 'Task' && name === opts.failTask) {
      const c = s.Catch![0]!;
      data = writePath(data, c.ResultPath, { Error: 'Lambda.Unknown' });
      name = c.Next;
      continue;
    }
    if (s.Type === 'Task') data = writePath(data, s.ResultPath, greenResult(name));
    if (s.Type === 'Pass') data = writePath(data, s.ResultPath, s.Result ?? data);
    if (s.End) throw new Error(`${name} ends the execution without a Succeed or Fail state`);
    name = s.Next!;
  }
  throw new Error(`no terminal state after 200 steps: ${visited.slice(-5).join(' -> ')}`);
}

describe('fitness: ingestion sync alarms are the only ops signal for a stale index', () => {
  // 1. Export failures alarm on a metric the sync path can actually move.
  it('alarms export Lambda Errors, not a DLQ no synchronous invoke can reach', () => {
    const t = syncedTemplate();
    const lambdaErrorAlarms = alarms(t).filter(
      (a) => a.Namespace === 'AWS/Lambda' && a.MetricName === 'Errors',
    );
    // gitlab + confluence exporters.
    expect(lambdaErrorAlarms.length, 'both exporters must alarm on Lambda Errors').toBe(2);
    for (const a of lambdaErrorAlarms) {
      expect(a.Statistic).toBe('Sum');
      expect(a.Threshold).toBe(1);
      expect(a.AlarmActions && a.AlarmActions.length > 0, 'export error alarm has no SNS action').toBe(true);
    }

    // The export DLQs must no longer carry a depth alarm: nothing can write to them in this stack,
    // so such an alarm is a dead resource that reads as coverage. The ONE remaining queue-depth
    // alarm is the EventBridge target DLQ (assertion 4), which EventBridge itself writes.
    const queueDepthAlarms = alarms(t).filter((a) => a.Namespace === 'AWS/SQS');
    expect(queueDepthAlarms.length, 'only the EventBridge target DLQ may carry a depth alarm').toBe(1);
    expect(queueDepthAlarms[0].AlarmDescription).toMatch(/EventBridge/i);
  });

  // 2. A 4-hour machine timeout (not catchable in-machine) and an abort must page someone.
  it('alarms ExecutionsFailed AND ExecutionsTimedOut AND ExecutionsAborted', () => {
    const t = syncedTemplate();
    const stateMetrics = new Set(
      alarms(t).filter((a) => a.Namespace === 'AWS/States').map((a) => a.MetricName),
    );
    expect(stateMetrics).toContain('ExecutionsFailed');
    expect(stateMetrics).toContain('ExecutionsTimedOut');
    expect(stateMetrics).toContain('ExecutionsAborted');
    for (const a of alarms(t).filter((x) => x.Namespace === 'AWS/States')) {
      expect(a.AlarmActions && a.AlarmActions.length > 0, `${a.MetricName} alarm has no SNS action`).toBe(true);
    }
  });

  // 3a. The watermark metric is published by the workflow, on the verified-fresh path ONLY.
  it('publishes the freshness metric on the verified-fresh path and nowhere else', () => {
    const t = syncedTemplate();
    const { States } = stateMachineDefinition(t);

    for (const source of ['gitlab', 'confluence']) {
      const publish = `PublishWatermark-${source}`;
      expect(Object.keys(States), `${publish} must exist`).toContain(publish);
      // A CloudWatch alarm cannot read a DynamoDB item - the metric is what makes the watermark
      // observable. It is reached ONLY after the exportComplete===true arm has durably written
      // the watermark. Publishing first would let a failed PutItem suppress the stale-evidence
      // alarm for the whole freshness window while /query reports the index stale (D-75).
      const choice = States[`ExportComplete-${source}`] as { Choices: { Next: string }[]; Default: string };
      expect(choice.Choices.map((c) => c.Next)).toEqual([`CommitSource-${source}`]);
      expect(choice.Default).toBe(`NotifyIncomplete-${source}`);
      // TOKEN is the partition ({ Ref: 'AWS::Partition' }), replaced by the flattener above.
      expect(States[publish].Resource).toBe('arn:TOKEN:states:::aws-sdk:cloudwatch:putMetricData');
      expect(States[`CommitSource-${source}`].Next).toBe(publish);
      // D-70: the commit released the lease in the same transaction as the watermark, so the
      // heartbeat hands straight on; nothing after it touches the lease.
      expect(States[publish].Next).not.toMatch(/ReleaseLock/);
      // The incomplete-export branch deliberately withholds the watermark, so nothing on the way
      // from it to the shared release may publish the heartbeat.
      expect(States[`NotifyIncomplete-${source}`].Next).toBe(`ReleaseLock-${source}`);
    }
    // Exactly one publisher per branch - no second, laxer path to a heartbeat.
    expect(Object.keys(States).filter((s) => s.startsWith('PublishWatermark-')).length).toBe(2);

    // The execution role must actually be allowed to publish, or the task fails at runtime.
    const policies = JSON.stringify(t.findResources('AWS::IAM::Policy'));
    expect(policies).toContain('cloudwatch:PutMetricData');
  });

  // 3b. The alarm that catches every silent cause, including a succeeded-but-incomplete run.
  it('alarms SUM < 1 over the derived freshness window with TreatMissingData BREACHING, per source', () => {
    const t = syncedTemplate();
    for (const source of ['gitlab', 'confluence']) {
      const found = alarms(t).filter(
        (a) =>
          a.MetricName === 'SourceWatermarkUpdated' &&
          (a.Dimensions ?? []).some((d) => d.Name === 'Source' && d.Value === source),
      );
      expect(found.length, `exactly one freshness alarm for ${source}`).toBe(1);
      const a = found[0];
      expect(a.Statistic).toBe('Sum');
      expect(a.Threshold).toBe(1);
      expect(a.ComparisonOperator).toBe('LessThanThreshold');
      // THE assertion this whole file exists for: ops-alarm.ts defaults to notBreaching, which
      // would leave the alarm silent through exactly the silence it is meant to detect.
      expect(a.TreatMissingData, `${source} freshness alarm must treat missing data as BREACHING`)
        .toBe('breaching');
      // The window ops is paged after, asserted against the DERIVATION rather than a literal.
      //
      // This line used to read `.toBe(26 * 3600)`. The 26h came from "the 24-hour nightly cadence
      // plus a full 4-hour machine timeout" - and when the cadence became twice daily that premise
      // went false while this assertion kept passing, because it agreed with a number rather than
      // with a reason. Binding it to FRESHNESS_ALARM_WINDOW_HOURS means a future cadence change
      // moves the alarm and this test together, instead of pinning a stale value in place.
      //
      // The BOUNDS on that window - late enough not to page on a slow but correct night, early
      // enough to be a warning rather than a notification - are asserted in
      // sync-cadence.fitness.test.ts, which is where the three related numbers meet.
      //
      // CloudWatch caps a total evaluation range at 7 days, and at 1 day when the period is under
      // an hour - hence a 2-hour period, not a sub-hour one.
      expect((a.Period ?? 0) * (a.EvaluationPeriods ?? 0)).toBe(FRESHNESS_ALARM_WINDOW_HOURS * 3600);
      expect(a.Period).toBeGreaterThanOrEqual(3600);
      expect(a.AlarmActions && a.AlarmActions.length > 0, 'freshness alarm has no SNS action').toBe(true);
      // D-75: the alarm is the stale-index warning to ops. Answering no longer closes, so the
      // description must not send an operator after a refusal that does not happen.
      expect(a.AlarmDescription).toMatch(/stale/i);
      expect(a.AlarmDescription).not.toMatch(/answering closes|28h/i);
    }
  });

  // 4. The likeliest first-deploy failure: EventBridge cannot start the machine at all.
  it('gives the EventBridge sync target a DLQ, a retry policy, and an alarm on the DLQ', () => {
    const t = syncedTemplate();
    t.hasResourceProperties('AWS::Events::Rule', {
      Targets: Match.arrayWith([
        Match.objectLike({
          DeadLetterConfig: { Arn: Match.anyValue() },
          RetryPolicy: Match.objectLike({ MaximumRetryAttempts: Match.anyValue() }),
        }),
      ]),
    });

    // A DLQ EventBridge is not allowed to write to is worth nothing: creating one via the API
    // (which CDK does) does NOT attach the resource policy automatically.
    const queuePolicies = JSON.stringify(t.findResources('AWS::SQS::QueuePolicy'));
    expect(queuePolicies).toContain('events.amazonaws.com');
    expect(queuePolicies).toContain('sqs:SendMessage');

    // And the DLQ itself is alarmed - an unwatched DLQ is a silent failure with extra steps.
    const dlqAlarm = alarms(t).find(
      (a) => a.Namespace === 'AWS/SQS' && a.MetricName === 'ApproximateNumberOfMessagesVisible',
    );
    expect(dlqAlarm, 'sync target DLQ must be alarmed').toBeDefined();
    expect(dlqAlarm?.AlarmActions && dlqAlarm.AlarmActions.length > 0).toBe(true);
  });

  // 5. A quarantined document (not UTF-8, over 1 MB) succeeds the run, so no failure metric moves.
  // The engine writes one `RAG_INGEST_QUARANTINE` log line per quarantine (D-61); a metric filter
  // on each text exporter's log group turns it into a metric, and an alarm pages OpsAlerts.
  it('alarms every quarantined document through a metric filter on each exporter log group', () => {
    const t = syncedTemplate();
    const filters = Object.values(t.findResources('AWS::Logs::MetricFilter'))
      .map((r) => r.Properties as {
        FilterPattern: string;
        MetricTransformations: { MetricNamespace: string; MetricName: string; MetricValue: string }[];
      })
      .filter((f) => f.FilterPattern.includes('RAG_INGEST_QUARANTINE'));
    expect(filters.length, 'gitlab + confluence exporters each need a quarantine filter').toBe(2);
    for (const f of filters) {
      const [m] = f.MetricTransformations;
      expect(m.MetricValue).toBe('1');
      const alarm = alarms(t).find((a) => a.Namespace === m.MetricNamespace && a.MetricName === m.MetricName);
      expect(alarm, `no alarm on ${m.MetricName}`).toBeDefined();
      expect(alarm?.Statistic).toBe('Sum');
      expect(alarm?.Threshold).toBe(1);
      expect(alarm?.AlarmActions && alarm.AlarmActions.length > 0, `${m.MetricName} alarm has no SNS action`).toBe(true);
    }
  });

  // 6. A project or space that cannot be listed is kept and marked stale, and the run still
  // completes (D-74, ticket 07), so no failure metric moves. The engine writes one
  // `RAG_INGEST_PROJECT_STALE` line per stale project per run, naming it; a metric filter on each
  // text exporter's log group turns it into a metric, and an alarm pages OpsAlerts.
  it('alarms every stale project or space through a metric filter on each exporter log group', () => {
    const t = syncedTemplate();
    const filters = Object.values(t.findResources('AWS::Logs::MetricFilter'))
      .map((r) => r.Properties as {
        FilterPattern: string;
        MetricTransformations: { MetricNamespace: string; MetricName: string; MetricValue: string }[];
      })
      .filter((f) => f.FilterPattern.includes('RAG_INGEST_PROJECT_STALE'));
    expect(filters.length, 'gitlab + confluence exporters each need a stale-project filter').toBe(2);
    for (const f of filters) {
      const [m] = f.MetricTransformations;
      expect(m.MetricValue).toBe('1');
      const alarm = alarms(t).find((a) => a.Namespace === m.MetricNamespace && a.MetricName === m.MetricName);
      expect(alarm, `no alarm on ${m.MetricName}`).toBeDefined();
      expect(alarm?.Statistic).toBe('Sum');
      expect(alarm?.Threshold).toBe(1);
      expect(alarm?.AlarmActions && alarm.AlarmActions.length > 0, `${m.MetricName} alarm has no SNS action`).toBe(true);
    }
  });

  // 8. D-98: a failed branch must not starve the next source. Each branch ends its own failure
  // path (NotifyFailure -> ReleaseLockOnFailure -> MarkFailed) and hands on; the execution fails
  // only after every branch ran, so ExecutionsFailed still pages and Confluence still refreshes.
  it('runs the Confluence branch after a GitLab failure, then fails the execution (D-98)', () => {
    const { visited, end } = walk(stateMachineDefinition(syncedTemplate()), { failTask: 'Export-gitlab' });
    expect(visited).toEqual(expect.arrayContaining([
      'NotifyFailure-gitlab', 'ReleaseLockOnFailure-gitlab', 'MarkFailed-gitlab',
      'Export-confluence', 'CommitSource-confluence', 'PublishWatermark-confluence',
    ]));
    expect(visited).not.toContain('CommitSource-gitlab');
    expect(end).toEqual({ state: 'SyncFailed', type: 'Fail' });
  });

  it('ends an all-green run in Succeed (D-98)', () => {
    const { visited, end } = walk(stateMachineDefinition(syncedTemplate()), {});
    for (const s of ['gitlab', 'confluence']) expect(visited).toContain(`PublishWatermark-${s}`);
    expect(visited.filter((s) => s.startsWith('NotifyFailure-'))).toEqual([]);
    expect(end).toEqual({ state: 'SyncComplete', type: 'Succeed' });
  });

  // 7. A first sync larger than 1 run stops before the Lambda timeout, keeps the scopes it saved and
  // reports the run incomplete (D-96). The freshness alarm moves only after hours; the engine writes
  // one `RAG_INGEST_BUDGET_STOP` line naming the scopes left, and a metric filter on each text
  // exporter's log group pages OpsAlerts on the first one, so an operator learns the corpus is too
  // large for 1 run (next step: the fan-out, ticket 35).
  it('alarms every budget stop through a metric filter on each exporter log group', () => {
    const t = syncedTemplate();
    const filters = Object.values(t.findResources('AWS::Logs::MetricFilter'))
      .map((r) => r.Properties as {
        FilterPattern: string;
        MetricTransformations: { MetricNamespace: string; MetricName: string; MetricValue: string }[];
      })
      .filter((f) => f.FilterPattern.includes('RAG_INGEST_BUDGET_STOP'));
    expect(filters.length, 'gitlab + confluence exporters each need a budget-stop filter').toBe(2);
    for (const f of filters) {
      const [m] = f.MetricTransformations;
      expect(m.MetricValue).toBe('1');
      const alarm = alarms(t).find((a) => a.Namespace === m.MetricNamespace && a.MetricName === m.MetricName);
      expect(alarm, `no alarm on ${m.MetricName}`).toBeDefined();
      expect(alarm?.Statistic).toBe('Sum');
      expect(alarm?.Threshold).toBe(1);
      expect(alarm?.AlarmActions && alarm.AlarmActions.length > 0, `${m.MetricName} alarm has no SNS action`).toBe(true);
    }
  });
});
