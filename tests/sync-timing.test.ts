// The 1 home for the sync machines' timing numbers (infra/constructs/sync-timing.ts). Each test pins
// a number or a relation between numbers; architecture/sync-cadence checks the deployed values.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SYNC_TIMING, SOURCE_LOCK, HEALTHY_RUN_HOURS, RETRIERS, EXPORTER_BUSY_RETRY,
  LAMBDA_SERVICE_RETRY, SNS_RETRY, GET_JOB_RETRY, INGEST_STEP_RETRY, COMPLETION_RETRY,
  SYNC_SCHEDULE_HOURS_UTC, SYNC_SCHEDULE_EXPRESSION, retryWaitSeconds, exportBoundSeconds, historyBound, SYNC_PLAN,
} from '../infra/constructs/sync-timing.js';

const DAY = 86_400;

describe('sync timing', () => {
  it('both machines time out after 24 h; the ExportBatch Task timeout is above the Lambda timeout', () => {
    expect(SYNC_TIMING.exportAllTimeout.toSeconds()).toBe(DAY);
    expect(SYNC_TIMING.ingestTimeout.toSeconds()).toBe(DAY);
    expect(SYNC_TIMING.exporterLambdaTimeout.toSeconds()).toBe(900);
    expect(SYNC_TIMING.exportBatchTaskTimeout.toSeconds()).toBeGreaterThan(SYNC_TIMING.exporterLambdaTimeout.toSeconds());
  });

  // ADR-0022: the hold spans export, queue handoff and ingestion; IngestSource renews it at TakeLock.
  it('SOURCE_LOCK outlives every machine timeout plus the queue handoff plus 1 exporter call, and is 90,000 s', () => {
    const longestMachine = Math.max(SYNC_TIMING.exportAllTimeout.toSeconds(), SYNC_TIMING.ingestTimeout.toSeconds());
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

  it('the 6 retriers have the maximum waits of the design table (ADR-0022)', () => {
    expect(RETRIERS.length).toBe(6);
    expect([LAMBDA_SERVICE_RETRY, SNS_RETRY, INGEST_STEP_RETRY, COMPLETION_RETRY].map(retryWaitSeconds))
      .toEqual([14, 14, 35, 35]);
  });

  it('GetIngestionJob: 30 s timeout, as StartIngestionJob; its retrier waits at most 75 s, with full jitter (D-136)', () => {
    expect(SYNC_TIMING.getJobTimeout.toSeconds()).toBe(30);
    expect(SYNC_TIMING.getJobTimeout.toSeconds()).toBe(SYNC_TIMING.startJobTimeout.toSeconds());
    expect(GET_JOB_RETRY.maxAttempts).toBe(4);
    expect(GET_JOB_RETRY.jitterStrategy).toBe('FULL');
    expect(retryWaitSeconds(GET_JOB_RETRY)).toBe(75);
  });

  it('ExportAll runs at 03:00 and 12:00 UTC (KB-8, D-137)', () => {
    expect(SYNC_SCHEDULE_HOURS_UTC).toEqual([3, 12]);
    expect(SYNC_SCHEDULE_EXPRESSION).toBe('cron(0 3,12 * * ? *)');
  });

  it('a healthy run is under 4 h', () => {
    expect(HEALTHY_RUN_HOURS).toBe(4);
  });

  it('ExportAll: the first-import bound for 960 GitLab projects and 127 Confluence spaces fits in 24 h', () => {
    // GitLab: 48 batches x 900 s + 3 short Tasks x 1,364 s = 47,292 s (13.1 h, section 6.1.1).
    expect(exportBoundSeconds({ gitlab: 960, confluence: 127 })).toBe(47_292);
    expect(exportBoundSeconds({ gitlab: 960, confluence: 127 })).toBeLessThanOrEqual(DAY);
    // Confluence alone: 26 batches x 900 s + 4,092 s = 27,492 s (7.6 h).
    expect(exportBoundSeconds({ gitlab: 0, confluence: 127 })).toBe(27_492);
    // The bound passes 24 h at 92 batches of 20 GitLab projects (section 6.1.1: "about 1,820").
    expect(exportBoundSeconds({ gitlab: 1_820, confluence: 0 })).toBeLessThanOrEqual(DAY);
    expect(exportBoundSeconds({ gitlab: 1_840, confluence: 0 })).toBeGreaterThan(DAY);
  });

  it('reads the plan numbers from contracts/sync-protocol.contract.json, the file the Python plan reads (D-131)', () => {
    const plan = JSON.parse(readFileSync(join(__dirname, '..', 'contracts', 'sync-protocol.contract.json'), 'utf8')).plan;
    expect(SYNC_PLAN).toEqual(plan);
    // The batch budget is half the exporter Lambda timeout (section 7.2).
    expect(plan.batchBudgetSeconds * 2).toBe(SYNC_TIMING.exporterLambdaTimeout.toSeconds());
    // The bound uses the contract's first-import batch size: 7 full GitLab batches, 7 x 900 s + 3 x 1,364 s.
    const { callsPerMinute, newScopeCalls } = plan.sources.gitlab;
    const perBatch = Math.floor((plan.batchBudgetSeconds / 60) * callsPerMinute / newScopeCalls);
    expect(exportBoundSeconds({ gitlab: 7 * perBatch, confluence: 0 })).toBe(7 * 900 + 3 * 1_364);
    expect(exportBoundSeconds({ gitlab: 7 * perBatch + 1, confluence: 0 })).toBe(8 * 900 + 3 * 1_364);
  });

  it('history: both machines stay under 80 % of the 25,000-event quota (section 6.4)', () => {
    const bound = historyBound(960 + 127);
    expect(bound.exportAll).toBe(7_759);
    expect(bound.ingestAll).toBe(13_160);
    for (const events of Object.values(bound)) expect(events).toBeLessThan(20_000);
    // ExportAll passes 20,000 events at about 2,830 scopes.
    expect(historyBound(2_830).exportAll).toBeLessThan(20_000);
    expect(historyBound(2_840).exportAll).toBeGreaterThan(20_000);
  });
});
