// Fitness: the sync runs at 03:00 and 15:00 UTC and the freshness windows follow (D-39, D-40).
// FITNESS (author-owned - do not weaken): the sync cadence must survive one bad run.
//
// Three numbers have to agree, and they live in three different files, so nothing but this test
// relates them:
//
//   SYNC_MACHINE_TIMEOUT      how long a run may hold its source lease   (sync-workflow-construct)
//   SYNC_SCHEDULE_HOURS_UTC   when runs start                            (sync-workflow-construct)
//   INDEX_WARN_AFTER_HOURS    how old the index may be before /query reports it stale  (query-api)
//
// The failure this exists to prevent is arithmetic, not a bug in any one of them. With a single
// run at 03:00 and the old 28-hour refusal, ONE failed sync closed answering the same working
// morning. D-75 replaced that refusal with a `stale` flag (context indexWarnAfterHours, default 48),
// but the arithmetic still matters: one failed run must not show every user a stale warning, and
// ops must be paged before users see one.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';
import {
  FRESHNESS_ALARM_WINDOW_HOURS,
  MAX_HEALTHY_WATERMARK_SILENCE_HOURS,
  SYNC_MACHINE_TIMEOUT,
  SYNC_SCHEDULE_HOURS_UTC,
} from '../../infra/constructs/sync-workflow-construct.js';

// The waits between consecutive runs, wrapping midnight - a [3, 23] pair is 4 hours apart at the
// wrap, not 20, and reading only the forward differences would miss that.
function gapsHours(hours: readonly number[]): number[] {
  const sorted = [...hours].sort((a, b) => a - b);
  return sorted.map((h, i) =>
    i === sorted.length - 1 ? sorted[0]! + 24 - h : sorted[i + 1]! - h);
}

// Worst-case watermark age after ONE missed run: the largest sum of two consecutive waits, since
// a miss means the next capture lands two gaps after the last good one.
//
// This replaces a first version that used `smallest gap x 2`, which measured the wrong thing. For
// [3, 18] that gives 18h when the true worst case is 24h - it UNDERSTATES, so it could have
// passed a schedule that was not actually safe. Caught by a mutation that was supposed to fail
// and didn't.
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

describe('fitness: the sync cadence survives one missed run', () => {
  it('runs more than once per stale-index threshold', () => {
    expect(SYNC_SCHEDULE_HOURS_UTC.length, 'one run a day leaves no slack at all').toBeGreaterThan(1);
  });

  // THE INVARIANT. Miss one run and the next capture lands two gaps after the last good one, so
  // the index stays unflagged through a single failure only while that worst case stays under the
  // stale-index threshold. At two runs a day it is 24h, whatever the split, because consecutive
  // gaps always sum to a day. Repeated failures do mark it stale, and should: the pipeline is
  // broken by then, and users must see that their answers rest on an old index.
  it('one missed run does not mark the index stale', () => {
    const worst = worstAgeAfterOneMissHours(SYNC_SCHEDULE_HOURS_UTC);
    const threshold = deployedIndexWarnHours();
    expect(worst, `a missed run leaves the watermark ${worst}h old, against a ${threshold}h threshold`)
      .toBeLessThan(threshold);
  });

  // Each run leases its sources for the machine's whole timeout. Runs closer together than that
  // would have the second exporting nothing and alerting, every day, by design.
  it('consecutive runs cannot contend for the source lease', () => {
    const gap = Math.min(...gapsHours(SYNC_SCHEDULE_HOURS_UTC));
    expect(gap, 'a run must finish, worst case, before the next begins')
      .toBeGreaterThan(SYNC_MACHINE_TIMEOUT.toHours());
  });

  // And the schedule actually deployed matches the declared one - the constant above is only
  // worth checking if the template follows it.
  //
  // ENABLED only, deliberately. The exporters keep their OWN schedule rules (logical ID
  // 'NightlySchedule', default 03:00 UTC) in the template, left
  // disabled because the workflow is the single sync owner; counting those made the first version
  // of this test read four runs at [3, 3, 3, 15]. The next assertion pins that they stay off,
  // since an exporter running on its own schedule would contend for the very lease the workflow
  // takes.
  function scheduledRules() {
    const app = new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' } });
    const template = Template.fromStack(buildIngestionStack(app, false));
    return Object.values(template.findResources('AWS::Events::Rule'))
      .map((r) => (r as any).Properties)
      .filter((p) => typeof p?.ScheduleExpression === 'string')
      .map((p) => ({
        hour: Number(String(p.ScheduleExpression).replace(/^cron\(\s*\d+\s+/, '').split(/\s+/)[0]),
        enabled: p.State !== 'DISABLED',
      }));
  }

  it('deploys exactly the declared schedule', () => {
    const hours = scheduledRules().filter((r) => r.enabled).map((r) => r.hour).sort((a, b) => a - b);
    expect(hours).toEqual([...SYNC_SCHEDULE_HOURS_UTC].sort((a, b) => a - b));
  });

  it('leaves the exporters own schedules disabled, so there is one sync owner', () => {
    const disabled = scheduledRules().filter((r) => !r.enabled);
    expect(disabled.length, 'the exporter schedules should still exist, switched off').toBeGreaterThan(0);
  });
});

// The freshness alarm is the only thing that tells an operator the index is going stale, and it
// has to sit in a window bounded on BOTH sides. Too early and it pages on a slow but correct
// night, which trains people to ignore it. Too late and users already see a stale index before
// ops hears of it (D-75: a stale index answers and alarms instead of refusing).
//
// This was a live defect, not a hypothetical: the window was a hard-coded 26h, justified as "the
// 24-hour nightly cadence plus a full 4-hour machine timeout". Moving to two runs a day left that
// premise false and nothing said so - 26h of silence then meant TWO missed runs, and the page
// would have arrived roughly two hours before the old 28-hour gate closed instead of half a day.
describe('fitness: the freshness alarm warns before users see a stale index', () => {
  it('does not page on the longest silence a healthy system can produce', () => {
    expect(FRESHNESS_ALARM_WINDOW_HOURS,
      `a fast run followed by a slow one is ${MAX_HEALTHY_WATERMARK_SILENCE_HOURS}h of legitimate silence`)
      .toBeGreaterThan(MAX_HEALTHY_WATERMARK_SILENCE_HOURS);
  });

  it('pages with real warning left, not as the index turns stale', () => {
    const window = deployedIndexWarnHours();
    expect(FRESHNESS_ALARM_WINDOW_HOURS, 'the alarm must fire before users see a stale index')
      .toBeLessThan(window);
    // A page that lands minutes before users see the stale flag is not actionable. A quarter of
    // the threshold is an arbitrary line, but SOME lower bound on warning time has to be asserted
    // or "before stale" quietly degrades into "as it turns stale".
    expect(window - FRESHNESS_ALARM_WINDOW_HOURS, 'too little warning to act on')
      .toBeGreaterThan(window / 4);
  });

  it('tracks the cadence rather than restating it', () => {
    // If the schedule changes, the alarm must move with it. Pinning the derivation rather than the
    // number is the whole point - the previous hard-coded 26h went stale silently.
    expect(MAX_HEALTHY_WATERMARK_SILENCE_HOURS).toBe(
      Math.min(...gapsHours(SYNC_SCHEDULE_HOURS_UTC)) + SYNC_MACHINE_TIMEOUT.toHours(),
    );
  });
});
