// The in-memory import that the sample generators share (gen-seed-metadata.ts, gen-confluence-samples.ts).
// It runs the same project or space path as the Lambda: claim the checkpoint, call `importBatch` until it is
// done. The checkpoints and the objects live in memory, with no lock, so the generators write exactly the
// bytes a real sync writes.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { CheckpointConflict, claimCheckpoint, type CheckpointStorePort, type StoredCheckpoint } from '../ingestion/core/checkpoint-claim.js';
import { importBatch, type Logger, type ObjectStore, type SourceAdapter } from '../ingestion/core/engine-run.js';
import type { BatchResult, ImportResult } from '../ingestion/core/engine-state.js';

export type LocalImportResult = Pick<ImportResult, 'importComplete' | 'excluded' | 'unreadable'>;

// The generators print their own one line. The engine's log lines would bury it.
const quiet: Logger = { info: () => undefined, error: () => undefined };

class MemoryCheckpoints implements CheckpointStorePort {
  private readonly objects = new Map<string, { body: string; etag: string }>();
  private writes = 0;

  async read(projectOrSpace: string): Promise<StoredCheckpoint> {
    const stored = this.objects.get(projectOrSpace);
    return { body: stored?.body ?? null, etag: stored?.etag ?? null };
  }

  async write(projectOrSpace: string, body: string, etag: string | null): Promise<string> {
    if ((this.objects.get(projectOrSpace)?.etag ?? null) !== etag) throw new CheckpointConflict(projectOrSpace);
    this.writes += 1;
    const next = String(this.writes);
    this.objects.set(projectOrSpace, { body, etag: next });
    return next;
  }
}

/** The objects the engine writes, in memory, keyed by their S3 key. */
export class MemoryObjectStore implements ObjectStore {
  readonly objects = new Map<string, Buffer>();

  async get(key: string): Promise<Buffer | null> {
    return this.objects.get(key) ?? null;
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    this.objects.set(key, Buffer.from(body));
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}

/** Import every project or space of `adapter` into `store`, one claim and batch loop each. */
export async function importLocally<R>(adapter: SourceAdapter<R>, store: ObjectStore): Promise<LocalImportResult> {
  const checkpoints = new MemoryCheckpoints();
  let total: LocalImportResult = { importComplete: true, excluded: 0, unreadable: 0 };
  for (const projectOrSpace of adapter.projectsOrSpaces) {
    let out: BatchResult;
    do {
      const claim = await claimCheckpoint(checkpoints, projectOrSpace, 'local', '2999-01-01T00:00:00Z');
      out = await importBatch(adapter, store, projectOrSpace, claim, async () => undefined, { log: quiet });
    } while (out.status !== 'done');
    total = {
      importComplete: total.importComplete && out.result.importComplete,
      excluded: total.excluded + out.result.excluded,
      unreadable: total.unreadable + out.result.unreadable,
    };
  }
  return total;
}

/** Every file under `dir` (none when it does not exist), keyed by its POSIX path below `dir`. */
export function filesUnder(dir: string): Record<string, Buffer> {
  const out: Record<string, Buffer> = {};
  if (!existsSync(dir)) return out;
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else out[relative(dir, path).split(sep).join('/')] = readFileSync(path);
    }
  };
  walk(dir);
  return out;
}

export function sameFiles(a: Record<string, Buffer>, b: Record<string, Buffer>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && a[key]!.equals(b[key]!));
}
