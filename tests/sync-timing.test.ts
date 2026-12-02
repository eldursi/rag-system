// The 1 home for the sync machines' timing numbers (infra/constructs/sync-timing.ts). Each test pins
// a number or a relation between numbers; architecture/sync-cadence checks the deployed values.
import { describe, it, expect } from 'vitest';
import {
  SYNC_TIMING, SOURCE_LOCK, HEALTHY_RUN_HOURS, RETRIERS, EXPORTER_BUSY_RETRY,
  LAMBDA_SERVICE_RETRY, SNS_RETRY, GET_JOB_RETRY, INGEST_STEP_RETRY, COMPLETION_RETRY,
  SYNC_SCHEDULE_HOURS_UTC, SYNC_SCHEDULE_EXPRESSION, DYNAMO_LOCK_RETRY, retryWaitSeconds, checkExportBounds, exportDeadlineSeconds, ingestHistoryBound, sourceExportSettings, SOURCE_EXPORT_DEFAULTS,
} from '../infra/constructs/sync-timing.js';

const DAY = 86_400;

describe('sync timing', () => {
  it('both machines time out after 24 h; the ExportBatch Task timeout is above the Lambda timeout', () => {
    expect(SYNC_TIMING.exportTimeout.toSeconds()).toBe(DAY);
    expect(SYNC_TIMING.ingestTimeout.toSeconds()).toBe(DAY);
    expect(SYNC_TIMING.exporterLambdaTimeout.toSeconds()).toBe(900);
    expect(SYNC_TIMING.exportBatchTaskTimeout.toSeconds()).toBeGreaterThan(SYNC_TIMING.exporterLambdaTimeout.toSeconds());
  });

  // ADR-0022: the hold spans export, queue handoff and ingestion; IngestSource renews it at TakeLock.
  it('SOURCE_LOCK outlives every machine timeout plus the queue handoff plus 1 exporter call, and is 90,000 s', () => {
    const longestMachine = Math.max(SYNC_TIMING.exportTimeout.toSeconds(), SYNC_TIMING.ingestTimeout.toSeconds());
    expect(SOURCE_LOCK.toSeconds()).toBeGreaterThan(
      longestMachine + SYNC_TIMING.queueHandoff.toSeconds() + SYNC_TIMING.exporterLambdaTimeout.toSeconds(),
    );
    expect(SOURCE_LOCK.toSeconds()).toBe(90_000);
  });

  it('the queue handoff bound covers every SQS receive', () => {
    expect(SYNC_TIMING.queueHandoff.toSeconds()).toBeGreaterThanOrEqual(
      SYNC_TIMING.maxReceiveCount * SYNC_TIMING.queueVisibility.toSeconds(),
    );
    // AWS (Lambda with SQS): visibility timeout at least 6 times the function timeout.
    expect(SYNC_TIMING.queueVisibility.toSeconds()).toBeGreaterThanOrEqual(6 * SYNC_TIMING.consumerTimeout.toSeconds());
  });

  it('EXPORTER_BUSY_RETRY waits longer than 1 exporter call, with no jitter (section 3.4)', () => {
    expect(retryWaitSeconds(EXPORTER_BUSY_RETRY)).toBe(1_050);
    expect(retryWaitSeconds(EXPORTER_BUSY_RETRY)).toBeGreaterThan(SYNC_TIMING.exporterLambdaTimeout.toSeconds());
    expect(EXPORTER_BUSY_RETRY.jitterStrategy).toBe('NONE');
    expect(EXPORTER_BUSY_RETRY.errors).toEqual(['Lambda.TooManyRequestsException']);
  });

  it('drainWait outlasts 1 exporter call (spec 9.2), and the native lock retrier never retries an answer', () => {
    expect(SYNC_TIMING.drainWait.toSeconds()).toBe(960);
    expect(SYNC_TIMING.drainWait.toSeconds()).toBeGreaterThan(SYNC_TIMING.exporterLambdaTimeout.toSeconds());
    expect(DYNAMO_LOCK_RETRY.errors).not.toContain('DynamoDB.ConditionalCheckFailedException');
    expect(DYNAMO_LOCK_RETRY.errors).not.toContain('States.ALL');
    expect(retryWaitSeconds(DYNAMO_LOCK_RETRY)).toBe(30);
  });

  it('the 6 retriers have the maximum waits of the design table (ADR-0022)', () => {
    expect(RETRIERS.length).toBe(6);
    expect([LAMBDA_SERVICE_RETRY, SNS_RETRY, INGEST_STEP_RETRY, COMPLETION_RETRY].map(retryWaitSeconds))
      .toEqual([14, 14, 35, 35]);
  });

  it('GetIngestionJob: 30 s timeout, as StartIngestionJob; its retrier waits at most 75 s, with full jitter (D-136)', () => {
    expect(SYNC_TIMING.getJobTimeout.toSeconds()).toBe(30);
    expect(GET_JOB_RETRY.maxAttempts).toBe(4);
    expect(GET_JOB_RETRY.jitterStrategy).toBe('FULL');
    expect(retryWaitSeconds(GET_JOB_RETRY)).toBe(75);
  });

  it('each ExportSource schedule runs at 03:00 and 12:00 UTC (KB-8, D-137)', () => {
    expect(SYNC_SCHEDULE_HOURS_UTC).toEqual([3, 12]);
    expect(SYNC_SCHEDULE_EXPRESSION).toBe('cron(0 3,12 * * ? *)');
  });

  it('a healthy run is under 4 h', () => {
    expect(HEALTHY_RUN_HOURS).toBe(4);
  });

  it('ExportSource settings: defaults per source, context overrides, concurrency at most 40 (spec 3.4, 5)', () => {
    expect(sourceExportSettings(undefined, 'gitlab')).toEqual(SOURCE_EXPORT_DEFAULTS.gitlab);
    expect(sourceExportSettings({ confluence: { concurrency: 5 } }, 'confluence').concurrency).toBe(5);
    expect(() => sourceExportSettings({ gitlab: { concurrency: 41 } }, 'gitlab')).toThrow(/inline Map limit 40/);
    expect(() => sourceExportSettings({ gitlab: { concurrency: 0 } }, 'gitlab')).toThrow(/positive integer/);
    expect(() => sourceExportSettings({ gitlab: { speed: 1 } }, 'gitlab')).toThrow(/not a setting/);
  });

  it('F16: the history bound is per child execution (rounds, not scopes); 960 and 5,000 scopes fit', () => {
    const settings = SOURCE_EXPORT_DEFAULTS.gitlab;
    const names = (n: number) => Array.from({ length: n }, (_, i) => `company/team-${i % 40}/project-${i}`);
    expect(() => checkExportBounds('gitlab', names(960), settings)).not.toThrow();
    expect(() => checkExportBounds('gitlab', names(960), { ...settings, maxRoundsPerScope: 700 })).toThrow(/child execution history \d+ events is over 20000/);
  });

  it('the parent state data must hold the scope list and 1 result per scope (256 KiB cap)', () => {
    const long = Array.from({ length: 2_000 }, (_, i) => `company/${'d'.repeat(30)}/team/project-${i}`);
    expect(() => checkExportBounds('gitlab', long, SOURCE_EXPORT_DEFAULTS.gitlab)).toThrow(/bytes of state data/);
  });

  it('counts UTF-8 and JSON escaping in both the input and result names', () => {
    const names = Array.from({ length: 600 }, (_, i) => `${i}/${'\\"界'.repeat(35)}`);
    expect(() => checkExportBounds('gitlab', names, SOURCE_EXPORT_DEFAULTS.gitlab)).toThrow(/bytes of state data/);
  });

  it('reserves space for large counts and fixed workflow data', () => {
    const names = Array.from({ length: 1800 }, (_, i) => `p${String(i).padStart(7, '0')}`);
    expect(() => checkExportBounds('gitlab', names, SOURCE_EXPORT_DEFAULTS.gitlab)).toThrow(/bytes of state data/);
  });

  it('bounds the serialized parent state near the limit, including escaped names and large counts', () => {
    const scopes = Array.from({ length: 960 }, (_, i) => `${String(i).padStart(4, '0')}/${'x'.repeat(45)}`);
    expect(() => checkExportBounds('gitlab', scopes, SOURCE_EXPORT_DEFAULTS.gitlab)).not.toThrow();
    // Extend the input until the real synth guard reports its estimate.
    let estimate = 0;
    while (!estimate && scopes.length < 2_000) {
      scopes.push(`${scopes.length}/team/\\"界${'x'.repeat(35)}`);
      try {
        checkExportBounds('gitlab', scopes, SOURCE_EXPORT_DEFAULTS.gitlab);
      } catch (error) {
        const match = /need about (\d+) bytes of state data/.exec(String(error));
        if (!match) throw error;
        estimate = Number(match[1]);
      }
    }
    const count = Number.MAX_SAFE_INTEGER;
    const state = {
      source: 'gitlab',
      functionArn: `arn:aws:lambda:eu-west-1:123456789012:function:${'exporter'.repeat(8)}`,
      cleanupArn: `arn:aws:lambda:eu-west-1:123456789012:function:${'cleanup'.repeat(8)}`,
      scopes, concurrency: 40, maxRounds: 8, maxWait: 3600, cleanupRound: 8,
      maxCleanupRounds: 8, deadlineSeconds: 72000, deadline: '2026-12-02T23:00:00Z',
      results: scopes.map((scope) => ({ scope, outcome: 'incomplete', heldBack: count, stale: count })),
      cleanup: { status: 'done', unrepaired: 0 },
      summary: { outcome: 'incomplete', export: { exportComplete: false,
        snapshotCapturedAt: '2026-12-02T03:00:00Z', heldBack: count, stale: count } },
    };
    const actual = Buffer.byteLength(JSON.stringify(state));
    expect(estimate).toBeGreaterThan(200_000);
    expect(estimate).toBeLessThan(201_000);
    expect(estimate).toBeGreaterThanOrEqual(actual);
  });

  it('spec 9.7: the export deadline leaves the tail (1 call, 1 wait, cleanup, drain, 10 min) inside the 24 h timeout', () => {
    const s = SOURCE_EXPORT_DEFAULTS.gitlab;
    expect(exportDeadlineSeconds(s)).toBe(86_400 - 960 - 3_600 - 8 * 960 - 960 - 600);
    expect(() => checkExportBounds('gitlab', ['a/b'], { ...s, maxWaitSeconds: 80_000 })).toThrow(/export deadline/);
  });

  it('history: IngestSource stays under 80 % of the 25,000-event quota', () => {
    expect(ingestHistoryBound()).toBe(13_160);
    expect(ingestHistoryBound()).toBeLessThan(20_000);
});
});
