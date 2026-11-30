// Architecture test (D-39, D-40, D-137): the sync cadence survives 1 missed run. The schedule, a healthy run,
// SOURCE_LOCK and the stale-index threshold live in different files; this test relates them, reading
// the deployed values from the synthesized stacks.
import { describe, it, expect } from 'vitest';
import type { Template } from 'aws-cdk-lib/assertions';
import {
  FRESHNESS_ALARM_WINDOW_HOURS,
  HEALTHY_RUN_HOURS,
  MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS,
  SYNC_SCHEDULE_HOURS_UTC,
} from '../../infra/constructs/sync-timing.js';
import { definitions } from '../support/asl-simulator.js';
import { queryLambdaEnv, synthIngestion, synthRetrieval } from '../support/synth.js';

// The waits between consecutive runs, wrapping midnight - a [3, 23] pair is 4 hours apart at the
// wrap, not 20, and reading only the forward differences would miss that.
function gapsHours(hours: readonly number[]): number[] {
  const sorted = [...hours].sort((a, b) => a - b);
  return sorted.map((h, i) =>
    i === sorted.length - 1 ? sorted[0]! + 24 - h : sorted[i + 1]! - h);
}

// Worst-case last complete sync age after ONE missed run: the largest sum of two consecutive waits, since
// a miss means the next capture lands two gaps after the last good one.
function worstAgeAfterOneMissHours(hours: readonly number[]): number {
  const g = gapsHours(hours);
  return Math.max(...g.map((gap, i) => gap + g[(i + 1) % g.length]!));
}

// The deployed stale-index threshold (D-75), read off the synthesized query Lambda.
const deployedIndexWarnHours = (): number => Number(queryLambdaEnv(synthRetrieval()).INDEX_WARN_AFTER_HOURS);

const configured = (): Template => synthIngestion({ gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' });

describe('architecture: the sync cadence survives one missed run', () => {
  it('runs more than once per stale-index threshold', () => {
    expect(SYNC_SCHEDULE_HOURS_UTC.length, 'one run a day leaves no slack at all').toBeGreaterThan(1);
  });

  // Miss one run and the next capture lands two gaps after the last good one, so
  // the index stays unflagged through a single failure only while that worst case stays under the
  // stale-index threshold.
  it('one missed run does not mark the index stale', () => {
    const worst = worstAgeAfterOneMissHours(SYNC_SCHEDULE_HOURS_UTC);
    const threshold = deployedIndexWarnHours();
    expect(worst, `a missed run leaves the last complete sync ${worst}h old, against a ${threshold}h threshold`)
      .toBeLessThan(threshold);
  });

  // After a machine timeout 1 exporter call can still run, so the lock must outlive every machine
  // timeout plus 1 exporter call, or an expired lock hands a source to a new run while the old one writes.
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
      const lock = Number(fn.Properties.Environment.Variables.SOURCE_LOCK_SECONDS);
      expect(lock).toBeGreaterThan(Math.max(...timeouts) + fn.Properties.Timeout);
    }
  });

  // 1 EventBridge Scheduler schedule starts ExportAll, and nothing else starts a sync.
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
describe('architecture: the freshness alarm warns before users see a stale index', () => {
  it('does not page on the longest silence a healthy system can produce', () => {
    expect(FRESHNESS_ALARM_WINDOW_HOURS,
      `a fast run followed by a slow one is ${MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS}h of legitimate silence`)
      .toBeGreaterThan(MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS);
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
    // The 24 h backstop timeouts would push the window past 48 h, so it uses HEALTHY_RUN_HOURS.
    // With unequal gaps a healthy system is silent for the longest gap plus 1 healthy run (D-137).
    expect(MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS).toBe(
      Math.max(...gapsHours(SYNC_SCHEDULE_HOURS_UTC)) + HEALTHY_RUN_HOURS,
    );
    expect(MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS).toBe(19);
    expect(FRESHNESS_ALARM_WINDOW_HOURS).toBe(22);
  });
});
