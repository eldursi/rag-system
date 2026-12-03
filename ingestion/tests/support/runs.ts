// Run the engine and the importer actions the way the sync machines do, with in-memory doubles. The
// TypeScript twin of runs.py.
import { claimCheckpoint } from '../../core/checkpoint-claim.js';
import { cleanupRemovedContent } from '../../core/cleanup-removed-content.js';
import { importBatch, type Logger, type SourceAdapter } from '../../core/engine-run.js';
import type { ImportResult } from '../../core/engine-state.js';
import { repairer } from '../../core/import-worker.js';
import { RecordingLogger, type Store } from './stores.js';

/** The simulated ImportSource reports every project or space as unreadable. */
export class SourceUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SourceUnavailable';
  }
}

export interface ImportAllOptions {
  readonly lastSync?: string;
  readonly log?: Logger;
}

/**
 * 1 ImportSource execution with no lock check: every allowlisted project or space is called until `done`
 * (`importBatch` under its claim), then `cleanupRemovedContent` removes projects or spaces that left the
 * allowlist. Returns the summed result. Checkpoints live in `store.checkpoints`.
 */
export async function importAll(adapter: SourceAdapter<any>, store: Store, options: ImportAllOptions = {}): Promise<ImportResult> {
  const { lastSync = '', log = new RecordingLogger() } = options;
  let total: ImportResult = { written: 0, markedRemoved: 0, importComplete: true, incomplete: 0, excluded: 0, unreadable: 0 };
  for (const scope of adapter.projectsOrSpaces) {
    for (;;) {
      // Each call is a later execution: a claim left by a killed call has expired (spec 9.1.3).
      const claim = await claimCheckpoint(store.checkpoints, scope, 'test-call', '2999-01-01T00:00:00Z', { stopped: async () => true });
      if (claim.needsRepair) await claim.repair(repairer(adapter, store, claim, async () => {}));
      const out = await importBatch(adapter, store, scope, claim, async () => {}, { lastSync, log });
      if (out.status === 'done') {
        const r = out.result;
        total = {
          written: total.written + r.written, markedRemoved: total.markedRemoved + r.markedRemoved,
          importComplete: total.importComplete && r.importComplete, incomplete: total.incomplete + r.incomplete,
          excluded: total.excluded + r.excluded, unreadable: total.unreadable + r.unreadable,
        };
        break;
      }
    }
  }
  // ImportSource's completion fails a source outage.
  if (adapter.projectsOrSpaces.length > 0 && total.unreadable === adapter.projectsOrSpaces.length) {
    throw new SourceUnavailable(`cannot list any allowlisted project or space of ${adapter.name}`);
  }
  for (;;) {
    const out = await cleanupRemovedContent({
      adapter, checkpoints: store.checkpoints, objects: store, assertOwner: async () => {}, limit: 500, shouldStop: () => false,
      invocation: 'test-cleanup', expiresAt: '2999-01-01T00:00:00Z',
    });
    if (out.status === 'done') break;
  }
  return total;
}
