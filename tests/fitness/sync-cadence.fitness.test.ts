// Fitness: the sync runs at 03:00 and 12:00 UTC and the freshness windows follow (D-39, D-40;
// design 69 v5.3 sections 6.2 and 6.3, changed on purpose in slice 69e, D-133, and on 2026-11-25,
// D-137: the schedule moved to 03:00 + 12:00, and the healthy silence now uses the LONGEST gap).
// FITNESS (author-owned - do not weaken): the sync cadence must survive one bad run.
//
// The numbers that have to agree live in different files, so nothing but this test relates them:
//
//   SYNC_SCHEDULE_HOURS_UTC   when ExportAll starts                         (sync-timing.ts)
//   HEALTHY_RUN_HOURS         how long a healthy run takes, at most        (sync-timing.ts)
//   SOURCE_LOCK               how long a lock lives without a release      (sync-timing.ts)
//   INDEX_WARN_AFTER_HOURS    how old the index may be before /query reports it stale  (query-api)
//
// Slice 69e replaced "the gap between runs must exceed the machine timeout" with the skip rule: a
// run that finds a source's lock held skips that source (design 69 D17, D27). So the lock no longer
// bounds the cadence. What must hold instead: an expired lock proves its holder has stopped
// (SOURCE_LOCK outlives every machine timeout plus 1 exporter call), and the freshness alarm pages
// inside the 48 h stale-index threshold.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';
import {
  FRESHNESS_ALARM_WINDOW_HOURS,
  HEALTHY_RUN_HOURS,
  MAX_HEALTHY_WATERMARK_SILENCE_HOURS,
  SYNC_SCHEDULE_HOURS_UTC,
} from '../../infra/constructs/sync-timing.js';
import { definitions } from '../support/asl-simulator.js';

// The waits between consecutive runs, wrapping midnight - a [3, 23] pair is 4 hours apart at the
// wrap, not 20, and reading only the forward differences would miss that.
function gapsHours(hours: readonly number[]): number[] {
  const sorted = [...hours].sort((a, b) => a - b);
  return sorted.map((h, i) =>
    i === sorted.length - 1 ? sorted[0]! + 24 - h : sorted[i + 1]! - h);
}

// Worst-case watermark age after ONE missed run: the largest sum of two consecutive waits, since
// a miss means the next capture lands two gaps after the last good one.
function worstAgeAfterOneMissHours(hours: readonly number[]): number {
  const g = gapsHours(hours);
  return Math.max(...g.map((gap, i) => gap + g[(i + 1) % g.length]!));
}

// The deployed stale-index threshold (D-75), read off the synthesised Lambda rather than
// re-declared here - a constant copied into the test would agree with itself forever.
function deployedIndexWarnHours(): number {
  const app = new App();
  const ingestion = buildIngestionStack(app, false);
  const template = Template.fromStack(buildRetrievalStack(app, ingestion, false));
  const fn = Object.values(template.findResources('AWS::Lambda::Function')).find(
    (f) => (f as any).Properties?.Environment?.Variables?.INDEX_WARN_AFTER_HOURS !== undefined,
  ) as any;
  expect(fn, 'a query Lambda carrying INDEX_WARN_AFTER_HOURS').toBeDefined();
  return Number(fn.Properties.Environment.Variables.INDEX_WARN_AFTER_HOURS);
}

function configured(): Template {
  const app = new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' } });
  return Template.fromStack(buildIngestionStack(app, false));
}

describe('fitness: the sync cadence survives one missed run', () => {
  it('runs more than once per stale-index threshold', () => {
    expect(SYNC_SCHEDULE_HOURS_UTC.length, 'one run a day leaves no slack at all').toBeGreaterThan(1);
  });

  // THE INVARIANT. Miss one run and the next capture lands two gaps after the last good one, so
  // the index stays unflagged through a single failure only while that worst case stays under the
  // stale-index threshold.
  it('one missed run does not mark the index stale', () => {
    const worst = worstAgeAfterOneMissHours(SYNC_SCHEDULE_HOURS_UTC);
    const threshold = deployedIndexWarnHours();
    expect(worst, `a missed run leaves the watermark ${worst}h old, against a ${threshold}h threshold`)
      .toBeLessThan(threshold);
  });

  // Design 69 section 6.2: a hold starts and ends inside 1 execution, and after a machine timeout
  // 1 exporter call can still run. So the lock must outlive every machine timeout plus 1 exporter
  // call, or an expired lock would hand a source to a new run while the old one still writes.
  // Read off the template: the deployed numbers, not the constants.
  it('SOURCE_LOCK outlives every machine timeout plus 1 exporter call', () => {
    const t = configured();
    const machines = Object.values(definitions(t)) as { TimeoutSeconds?: number }[];
    expect(machines.length, 'ExportAll and IngestAll').toBe(2);
    const timeouts = machines.map((m) => m.TimeoutSeconds ?? 0);
    for (const t of timeouts) expect(t, 'each machine sets its own backstop timeout').toBeGreaterThan(0);
    const exporters = Object.values(t.findResources('AWS::Lambda::Function'))
      .filter((f) => String(f.Properties?.Handler).endsWith('_export.handler.lambda_handler'));
    expect(exporters).toHaveLength(2);
    for (const fn of exporters) {
      const lock = Number(fn.Properties.Environment.Variables.SOURCE_LEASE_SECONDS);
      expect(lock).toBeGreaterThan(Math.max(...timeouts) + fn.Properties.Timeout);
    }
  });

  // Design 69 D9: 1 EventBridge Scheduler schedule starts ExportAll, and nothing else starts a sync.
  it('deploys exactly the declared schedule, on ExportAll only', () => {
    const t = configured();
    const schedules = Object.values(t.findResources('AWS::Scheduler::Schedule')).map((r) => r.Properties);
    expect(schedules).toHaveLength(1);
    const s = schedules[0]!;
    const hours = [...SYNC_SCHEDULE_HOURS_UTC].sort((a, b) => a - b).join(',');
    expect(s.ScheduleExpression).toBe(`cron(0 ${hours} * * ? *)`);
    expect(s.ScheduleExpressionTimezone).toBe('UTC');
    expect(s.FlexibleTimeWindow).toEqual({ Mode: 'OFF' });
    expect(s.Target.RetryPolicy).toEqual({ MaximumRetryAttempts: 2, MaximumEventAgeInSeconds: 3600 });
    expect(s.Target.DeadLetterConfig?.Arn).toBeDefined();
    const machine = Object.entries(t.findResources('AWS::StepFunctions::StateMachine'))
      .find(([id]) => id.startsWith('ExportAll'))?.[0];
    expect(machine, 'the ExportAll machine').toBeDefined();
    expect(s.Target.Arn).toEqual({ Ref: machine });
  });

  it('no EventBridge rule targets a sync machine or an exporter', () => {
    const t = configured();
    const rules = JSON.stringify(t.findResources('AWS::Events::Rule'));
    expect(rules).not.toMatch(/StateMachine|Machine[0-9A-F]{8}|ExportFn/);
  });
});

// The freshness alarm is the only thing that tells an operator the index is going stale, and it
// has to sit in a window bounded on BOTH sides. Too early and it pages on a slow but correct run,
// which trains people to ignore it. Too late and users already see a stale index (D-75).
describe('fitness: the freshness alarm warns before users see a stale index', () => {
  it('does not page on the longest silence a healthy system can produce', () => {
    expect(FRESHNESS_ALARM_WINDOW_HOURS,
      `a fast run followed by a slow one is ${MAX_HEALTHY_WATERMARK_SILENCE_HOURS}h of legitimate silence`)
      .toBeGreaterThan(MAX_HEALTHY_WATERMARK_SILENCE_HOURS);
  });

  it('pages inside the 48 h stale-index threshold, with real warning left', () => {
    const window = deployedIndexWarnHours();
    expect(window).toBe(48);
    expect(FRESHNESS_ALARM_WINDOW_HOURS, 'the alarm must fire before users see a stale index')
      .toBeLessThan(window);
    expect(window - FRESHNESS_ALARM_WINDOW_HOURS, 'too little warning to act on')
      .toBeGreaterThan(window / 4);
  });

  it('derives from the cadence and a healthy run, not from a machine timeout', () => {
    // Design 69 section 6.3: the 24 h backstop timeouts would push the window past 48 h, so the
    // window uses HEALTHY_RUN_HOURS (a steady-state run is under 1 h).
    // D-137: with unequal gaps (9 h and 15 h) a healthy system is silent for the LONGEST gap plus
    // 1 healthy run. The shortest gap (9 + 4 = 13 h) would page on a normal night.
    expect(MAX_HEALTHY_WATERMARK_SILENCE_HOURS).toBe(
      Math.max(...gapsHours(SYNC_SCHEDULE_HOURS_UTC)) + HEALTHY_RUN_HOURS,
    );
    expect(MAX_HEALTHY_WATERMARK_SILENCE_HOURS).toBe(19);
    expect(FRESHNESS_ALARM_WINDOW_HOURS).toBe(22);
  });
});
