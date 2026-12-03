// Finding 1 of the 2026-12-02 code review (D-267): the importer checks its deadline only after each step of
// CHECKPOINT_EVERY documents, and each call is paced at requestsPerMinute / concurrency. A step that outlasts the
// headroom between the stop point and the Duration alarm makes healthy calls trip the alarm or time out.
// Synth must refuse such a setting. The 2 worker constants live in a file the infra code does not import (core is pure, infra imports only
// types from it), so this reads their source.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  IMPORT_DURATION_ALARM, IMPORT_STEP_DOCUMENTS, IMPORT_STEP_HEADROOM_SECONDS, IMPORT_TIME_MARGIN, IMPORT_REQUESTS_PER_DOCUMENT,
  MAX_IMPORT_CONCURRENCY, SOURCE_IMPORT_DEFAULTS, SYNC_SOURCES, SYNC_TIMING, importStepSeconds, sourceImportSettings,
} from '../infra/constructs/sync-timing.js';
import { repoPath } from './support/repo.js';

const WORKER = 'ingestion/core/import-worker.ts';

function workerInt(name: string): number {
  const worker = readFileSync(repoPath(WORKER), 'utf8');
  const match = new RegExp(`^export const ${name} = ([\\d_]+);$`, 'm').exec(worker);
  if (!match) throw new Error(`${name} not found in ${WORKER}`);
  return Number(match[1]!.replaceAll('_', ''));
}

describe('import step time', () => {
  it('reads CHECKPOINT_EVERY and TIME_MARGIN_MS from the worker, so they cannot drift', () => {
    expect(IMPORT_STEP_DOCUMENTS).toBe(workerInt('CHECKPOINT_EVERY'));
    expect(IMPORT_TIME_MARGIN.toMilliseconds()).toBe(workerInt('TIME_MARGIN_MS'));
  });

  it('the headroom is the alarm threshold minus the planned stop point: 840 - 780 = 60 s', () => {
    const stopPoint = SYNC_TIMING.importerLambdaTimeout.toSeconds() - IMPORT_TIME_MARGIN.toSeconds();
    expect(IMPORT_STEP_HEADROOM_SECONDS).toBe(IMPORT_DURATION_ALARM.toSeconds() - stopPoint);
    expect(IMPORT_STEP_HEADROOM_SECONDS).toBe(60);
  });

  it('each importer makes 1 source request per document', () => {
    expect(IMPORT_REQUESTS_PER_DOCUMENT).toEqual({ gitlab: 1, confluence: 1 });
  });

  it('the defaults pass', () => {
    for (const source of SYNC_SOURCES) {
      expect(() => sourceImportSettings(undefined, source)).not.toThrow();
      expect(importStepSeconds(source, SOURCE_IMPORT_DEFAULTS[source])).toBeLessThanOrEqual(IMPORT_STEP_HEADROOM_SECONDS);
    }
  });

  it('a step is documents x requests x 60 x concurrency / requestsPerMinute seconds', () => {
    expect(importStepSeconds('gitlab', { requestsPerMinute: 200, concurrency: 8 })).toBe(60);
    expect(importStepSeconds('confluence', { requestsPerMinute: 300, concurrency: 12 })).toBe(60);
  });

  it('a concurrency that is too high for the default rate is refused, naming the setting', () => {
    expect(() => sourceImportSettings({ gitlab: { concurrency: 10 } }, 'gitlab')).toThrow(/sourceImport\.gitlab\.concurrency/);
    expect(() => sourceImportSettings({ confluence: { concurrency: 40 } }, 'confluence')).toThrow(/sourceImport\.confluence\.concurrency/);
    expect(MAX_IMPORT_CONCURRENCY).toBe(40);
  });

  it('the boundary: 60 s passes and the next concurrency is refused', () => {
    expect(sourceImportSettings({ gitlab: { concurrency: 8 } }, 'gitlab').concurrency).toBe(8);
    expect(() => sourceImportSettings({ gitlab: { concurrency: 9 } }, 'gitlab')).toThrow(/67\.5 s/);
    expect(sourceImportSettings({ confluence: { concurrency: 12 } }, 'confluence').concurrency).toBe(12);
    expect(() => sourceImportSettings({ confluence: { concurrency: 13 } }, 'confluence')).toThrow(/sourceImport\.confluence\.concurrency/);
  });

  it('a requestsPerMinute that is too low for the concurrency is refused, and a higher rate allows more concurrency', () => {
    expect(() => sourceImportSettings({ gitlab: { requestsPerMinute: 20 } }, 'gitlab')).toThrow(/sourceImport\.gitlab\.concurrency/);
    expect(sourceImportSettings({ gitlab: { requestsPerMinute: 1000, concurrency: 40 } }, 'gitlab').concurrency).toBe(40);
  });
});
