// Remove the projects and spaces that left the allowlist, in bounded, repeatable checkpoint batches. Each
// removed project or space is claimed like an import call (spec 9.1); a crashed batch repeats at most 1 batch.
import {
  CheckpointOwned, claimCheckpoint, expiredClaim, type CleanupCheckpointStore, type JsonObject,
} from './checkpoint-claim.js';
import { decodeCheckpoint, listingKey, metadataKey, type SourceShape } from './engine-state.js';
import type { ObjectStore } from './engine-run.js';
import { repairer } from './import-worker.js';
import { stableJson } from './formats.js';

/** A checkpoint cannot safely authorise the removal of its documents. */
export class CleanupUnsafe extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CleanupUnsafe';
  }
}

/** What cleanup needs of a source: its state format and the projects or spaces that stay. */
export interface CleanupAdapter extends SourceShape {
  readonly projectsOrSpaces: readonly string[];
}

export interface CleanupRequest {
  readonly adapter: CleanupAdapter;
  readonly checkpoints: CleanupCheckpointStore;
  readonly objects: ObjectStore;
  readonly assertOwner: () => Promise<void>;
  /** At most this many entries are deleted per call. */
  readonly limit: number;
  readonly shouldStop: () => boolean;
  readonly invocation: string;
  readonly expiresAt: string;
  readonly now?: Date;
}

/**
 * `unrepaired` counts the configured projects or spaces whose checkpoint still has a claim: ImportSource
 * sends no request while one exists, so a torn pair is never indexed. A live claim (another call) ends
 * this call with `more`. An expired claim belongs to a stopped call (spec 9.1.3): its torn pairs are
 * repaired first. The source lock must remain held.
 */
export interface CleanupResult {
  readonly status: 'done' | 'more';
  readonly unrepaired: number;
}

export async function cleanupRemovedContent(request: CleanupRequest): Promise<CleanupResult> {
  const { adapter, checkpoints, objects, assertOwner, limit, shouldStop, invocation, expiresAt } = request;
  const now = request.now ?? new Date();
  await assertOwner();
  let unrepaired = 0;
  const allowed = new Set(adapter.projectsOrSpaces);
  const allowedPrefixes = [...allowed].map((name) => adapter.documentPrefix(name));
  const names = checkpoints.listProjectsOrSpaces()[Symbol.asyncIterator]();
  let remaining = limit;
  while (!shouldStop()) {
    const next = await names.next();
    if (next.done) return { status: 'done', unrepaired };
    const projectOrSpace = next.value;
    if (allowed.has(projectOrSpace)) {
      // After the Map no worker call runs, so a claim left here is a crashed writer's: its in-flight pair may
      // be torn until the next call of that project or space repairs it. ImportSource then sends no request.
      const { body } = await checkpoints.read(projectOrSpace);
      if (body !== null && (JSON.parse(body) as JsonObject).claim != null) unrepaired += 1;
      continue;
    }
    if (remaining <= 0) return { status: 'more', unrepaired };
    if ((await checkpoints.read(projectOrSpace)).body === null) continue;
    await assertOwner();
    let claim;
    try {
      claim = await claimCheckpoint(checkpoints, projectOrSpace, invocation, expiresAt, {
        stopped: expiredClaim(checkpoints, projectOrSpace, now),
      });
    } catch (e) {
      if (e instanceof CheckpointOwned) return { status: 'more', unrepaired };
      throw e;
    }
    if (claim.needsRepair) await claim.repair(repairer(adapter, objects, claim, assertOwner));
    const payload = claim.state;
    const state = decodeCheckpoint(adapter, stableJson(payload));
    const prefix = adapter.documentPrefix(projectOrSpace);
    if ([...state.entries.keys()].some((key) => !key.startsWith(prefix) || allowedPrefixes.some((p) => key.startsWith(p)))) {
      throw new CleanupUnsafe(`${projectOrSpace} checkpoint contains a key outside its exclusive project or space`);
    }

    const selected = [...state.entries.keys()].sort().slice(0, remaining);
    if (selected.length > 0) {
      await assertOwner();
      await claim.beforeWrite(selected);
    }
    const deleted: string[] = [];
    for (const key of selected) {
      if (shouldStop()) break;
      await assertOwner();
      await objects.delete(metadataKey(key));
      await assertOwner();
      await objects.delete(key);
      deleted.push(key);
      remaining -= 1;
    }

    for (const key of deleted) delete (payload.entries as JsonObject)[key];
    await assertOwner();
    await claim.checkpoint(payload);
    await assertOwner();
    const entries = payload.entries as JsonObject | undefined;
    if (!entries || Object.keys(entries).length === 0) {
      await assertOwner();
      await objects.delete(listingKey(adapter, projectOrSpace)); // a saved listing (spec 3.1) goes with its checkpoint
      await claim.delete();
    } else {
      await claim.finish(payload);
      return { status: 'more', unrepaired };
    }
  }
  return { status: 'more', unrepaired };
}
