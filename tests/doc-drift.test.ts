// The code-grounded documents must state the numbers the code actually defines.
//
// `docs/system/architecture.md` opens by promising "every claim below was read out of a file in
// this repository". Nothing enforced that, and it stopped being true without anyone noticing.
//
// The sync cadence changed from once a day to twice (03:00 and 15:00 UTC) so that a single missed
// run could not close the 28-hour freshness gate. The code changed. Twenty-six live claims across
// the documentation did not, including `docs/RUNBOOK.md` telling on-call the sync "fires at 03:00
// UTC" while deciding whether a manual run would collide — there are two windows to avoid, and it
// named one. The deck said "nightly" fifteen times. A heartbeat alarm window was separately
// hard-coded at 26 hours from the same dead premise (D-40).
//
// So this is not a prose linter: it reads live constants out of the source and asserts the
// documents describing them are not contradicting them. The next person to change the cadence gets
// a red test naming the files to update.
//
// The OTHER check over these same documents — that none of them hands a reader a dangerous command
// — is `doc-unsafe-commands.test.ts`. Different trigger, different evidence, different file: this
// one is about numbers going stale, that one about a copy-paste being harmful. They were one file
// until the header above stopped describing half of it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  SYNC_SCHEDULE_HOURS_UTC,
  SYNC_MACHINE_TIMEOUT,
  FRESHNESS_ALARM_WINDOW_HOURS,
} from '../infra/constructs/sync-workflow-construct.js';
import { LIVE_DOCS, readDoc, repoPath } from './support/live-docs.js';

describe('the documentation states the sync cadence the code schedules', () => {
  it('finds documents to check (a guard that silently checks nothing is worse than none)', () => {
    // Without this, a broken walk would make every assertion below vacuously pass.
    expect(LIVE_DOCS.length).toBeGreaterThan(20);
    expect(LIVE_DOCS).toContain('docs/RUNBOOK.md');
    expect(LIVE_DOCS).toContain('docs/system/architecture.md');
  });

  it('no live document calls the sync "nightly"', () => {
    // The word IS the drift: it encodes a once-a-day premise the schedule abandoned. Any new
    // occurrence means someone described the old system.
    const offenders = LIVE_DOCS.filter((d) => /nightly/i.test(readDoc(d)));
    expect(
      offenders,
      `The sync runs at ${SYNC_SCHEDULE_HOURS_UTC.map((h) => `${String(h).padStart(2, '0')}:00`).join(' and ')} UTC, ` +
        'not nightly. Update these, or add the file to HISTORICAL if it is a dated record.',
    ).toEqual([]);
  });

  it('every hour these documents attribute to the sync is one the code schedules', () => {
    // Catches the subtler half: dropping the word "nightly" while still naming a single 03:00 run.
    const scheduled = new Set(SYNC_SCHEDULE_HOURS_UTC.map((h) => String(h).padStart(2, '0')));
    // The per-exporter crons the workflow replaces are real, documented, and disabled while it owns
    // syncing — so they are legitimate to mention.
    const perExporter = new Set(['03', '04']);
    const wrong: string[] = [];
    for (const doc of LIVE_DOCS) {
      for (const line of readDoc(doc).split('\n')) {
        if (!/\bsync\b/i.test(line)) continue;
        for (const [, hh] of line.matchAll(/\b(\d{2}):00 UTC/g)) {
          if (!scheduled.has(hh) && !perExporter.has(hh)) wrong.push(`${doc}: "${line.trim().slice(0, 90)}"`);
        }
      }
    }
    expect(wrong, `Scheduled sync hours are ${[...scheduled].join(', ')} UTC`).toEqual([]);
  });
});

describe('the freshness numbers in the docs are the ones the code enforces', () => {
  // The three numbers are a chain, and the chain is the safety property: a missed run must leave
  // the watermark younger than the gate, and ops must be paged before the gate closes.
  const FRESHNESS_CEILING_HOURS = 28; // src/adapters/dynamo/dynamo-freshness-gate.ts

  it('the freshness gate constant is still the 28 hours the docs describe', () => {
    // Read from source rather than imported: the adapter pulls in the AWS SDK, and this file must
    // stay cheap. If someone changes the constant, this fails and points at the documents below.
    const gate = readFileSync(repoPath('src/adapters/dynamo/dynamo-freshness-gate.ts'), 'utf8');
    const m = gate.match(/DEFAULT_MAX_FRESHNESS_SECONDS\s*=\s*(\d+)\s*\*\s*60\s*\*\s*60/);
    expect(m, 'DEFAULT_MAX_FRESHNESS_SECONDS no longer matches the expected shape').not.toBeNull();
    expect(Number(m![1])).toBe(FRESHNESS_CEILING_HOURS);
  });

  it('one missed run still leaves the watermark inside the gate', () => {
    // The reason the cadence is twice daily. If this inverts, answering closes the same working
    // morning as a single bad run — which is exactly what the change was made to prevent.
    const gaps = SYNC_SCHEDULE_HOURS_UTC.map((h, i, a) => {
      const next = a[(i + 1) % a.length]!;
      return (next - h + 24) % 24;
    });
    const worstAfterOneMiss = Math.max(...gaps.map((g, i, a) => g + a[(i + 1) % a.length]!));
    expect(worstAfterOneMiss).toBeLessThan(FRESHNESS_CEILING_HOURS);
  });

  it('ops is paged before the gate closes, not after', () => {
    expect(FRESHNESS_ALARM_WINDOW_HOURS).toBeLessThan(FRESHNESS_CEILING_HOURS);
    expect(SYNC_MACHINE_TIMEOUT.toHours()).toBeLessThan(FRESHNESS_ALARM_WINDOW_HOURS);
  });
});

describe('the metadata cap the documents budget against is the binding one', () => {
  // Two real caps at different scopes. The raw S3 Vectors service allows 2 KB filterable / 50 keys;
  // a Bedrock Knowledge Base ON S3 Vectors binds tighter at 1 KB total / 35 keys, and an over-limit
  // sidecar fails the ingestion job. Five places — including the construct that creates the KB —
  // asserted the binding figure was the mistaken one, which errs toward claiming headroom the
  // architecture does not have (D-25 as amended 2026-09-24).
  it('no live document or source file calls the 1 KB / 35-key cap the wrong figure', () => {
    const files = [...LIVE_DOCS, 'infra/constructs/s3-vectors-kb-construct.ts'];
    const offenders = files.filter((f) => /NOT the earlier\s*"?1\s?KB/i.test(readDoc(f)));
    expect(
      offenders,
      '1 KB / 35 keys is the BINDING cap for a Bedrock KB on S3 Vectors; 2 KB / 50 is the raw service limit.',
    ).toEqual([]);
  });
});

// The handoff's list of verification jobs must be the list CI defines, not a retyped copy.
//
// That claim is the single most trusted line either document carries - a reader deciding whether
// this branch is safe reads it and stops. It drifted anyway: both documents said "all five
// surfaces green" while `.gitlab-ci.yml` defined SIX validate jobs, and the omitted one was
// `backstage-plugin` - the job the CI file splits out in its own comment *because* required launch
// UI code can fail while every other job stays green. So the one surface the list dropped was the
// one added specifically to catch a silent failure. Found 2026-09-28, after the same class of
// staleness (a hand-copied count) had already been corrected once.
//
// Deliberately narrow: it asserts the handoff NAMES each job. Whether the job passes is what
// running it proves, and no test in this repo can stand in for that - see the P0b row, which
// records that this pipeline has never executed anywhere.
describe('the documented verification surfaces are the jobs CI actually defines', () => {
  /** Top-level `.gitlab-ci.yml` jobs whose stage is `validate`. */
  const validateJobs = (): string[] => {
    // A line-scan rather than a YAML parse: `js-yaml` is present only transitively here, and
    // ADR-0014's dependency rule means a test may not lean on something package.json does not
    // declare. The shape being read is two lines deep and lives in this repo.
    const lines = readDoc('.gitlab-ci.yml').split('\n');
    const jobs = lines.flatMap((line, i) => {
      const name = /^([a-z][a-z0-9_-]*):\s*$/.exec(line)?.[1];
      if (!name) return [];
      const stage = lines.slice(i + 1, i + 6).find((l) => /^\s+stage:/.test(l));
      return /stage:\s*validate\b/.test(stage ?? '') ? [name] : [];
    });
    expect(jobs.length, 'no `stage: validate` jobs found - .gitlab-ci.yml changed shape').toBeGreaterThan(0);
    return jobs;
  };

  it('names every validate job in the handoff, so none can be quietly dropped from the list', () => {
    const handoff = readDoc('docs/NEXT_AGENT_HANDOFF.md');
    const undocumented = validateJobs().filter((job) => !handoff.includes(job));

    expect(
      undocumented,
      'A validate job missing from the handoff is a surface nobody knows to run by hand - and by ' +
        'the P0b row, running it by hand is currently the ONLY way it runs. Add it to the ' +
        '"Validation actually run on this branch" section.',
    ).toEqual([]);
  });

  it('still sees the job whose omission prompted this test', () => {
    // Named explicitly: a regression here would mean the derivation above stopped seeing it, which
    // is exactly how the list went stale the first time.
    expect(validateJobs()).toContain('backstage-plugin');
  });
});
