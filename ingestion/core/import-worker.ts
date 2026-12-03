// 1 importer call: 1 bounded batch of 1 project or space, under source ownership and a conditional
// checkpoint claim (spec 2.2). The call checks the owner before it claims, repairs what a stopped call left
// in flight, runs the engine, and returns `more`, `retry`, `complete` or `failed`.
import { claimCheckpoint, expiredClaim, type CheckpointClaim, type CheckpointStorePort, type JsonObject } from './checkpoint-claim.js';
import { decodeCheckpoint, metadataKey, type SourceShape } from './engine-state.js';
import {
  IMPORT_BATCH_LOG_EVENT, ImportRequestInvalid, consoleLogger, importBatch,
  type Logger, type ObjectStore, type SourceAdapter,
} from './engine-run.js';
import { stableJson, utcIso } from './formats.js';
import type { LockHolderPort } from './source-lock-port.js';
import { DRAINING_ATTR, EXPIRES_ATTR, LockLost, OWNER_ATTR } from './source-record.js';

// The worker stops at a checkpoint once less than this is left of the Lambda call. The 2 constants below
// have 1 home here (R11): tests/import-step-time.test.ts reads them from this file.
export const TIME_MARGIN_MS = 120_000;
// Documents per checkpoint: small, so 1 step fits inside the time margin at the source rate.
export const CHECKPOINT_EVERY = 25;
export const CLAIM_MARGIN_MS = 60_000;

/** The part of the Lambda context that the call reads. */
export interface LambdaCall {
  readonly awsRequestId: string;
  getRemainingTimeInMillis(): number;
}

/** The event of 1 ImportSource child. */
export interface ImportEvent {
  readonly source?: unknown;
  readonly projectOrSpace?: unknown;
  readonly owner?: unknown;
}

/** What a source's wiring builds: its adapter and the engine's object store. */
export interface Wiring<R = unknown> {
  readonly adapter: SourceAdapter<R>;
  readonly store: ObjectStore;
}

/** The request counters of the call's retry policy, read only for the log line. */
export interface CallStats {
  readonly calls: number;
  readonly http429: number;
  readonly rateRemaining: string | null;
}

export type WorkerResult =
  | { readonly status: 'more' }
  | { readonly status: 'retry'; readonly retryAfterSeconds: number }
  | { readonly status: 'failed'; readonly error: 'ListingUnavailable' | 'DocumentReadFailed' }
  | { readonly status: 'complete'; readonly partial: boolean };

export interface ImportCallOptions {
  /** A fixed clock, for tests. */
  readonly now?: Date;
  readonly lastSync?: string;
  readonly retry?: CallStats;
  readonly log?: Logger;
}

export async function importCall<R>(
  event: ImportEvent,
  context: LambdaCall,
  source: string,
  wiring: Wiring<R>,
  lock: LockHolderPort,
  checkpoints: CheckpointStorePort,
  options: ImportCallOptions = {},
): Promise<WorkerResult> {
  const { lastSync = '', retry, log = consoleLogger } = options;
  const { projectOrSpace, owner } = event;
  if (event.source !== source) {
    throw new ImportRequestInvalid(`event source ${JSON.stringify(event.source)} is not this Lambda's SOURCE_NAME ${JSON.stringify(source)}`);
  }
  if (typeof owner !== 'string' || !owner.startsWith('import#')) throw new ImportRequestInvalid('a project or space call needs the import owner');
  const adapter = wiring.adapter;
  if (typeof projectOrSpace !== 'string' || !adapter.projectsOrSpaces.includes(projectOrSpace)) {
    throw new ImportRequestInvalid(`project or space is not configured for import: ${JSON.stringify(projectOrSpace)}`);
  }

  const clockNow = (): Date => options.now ?? new Date();

  const assertOwner = async (): Promise<void> => {
    const held = await lock.holder(source);
    if (held[OWNER_ATTR] !== owner) throw new LockLost(`${owner} does not hold the ${source} lock; writing nothing more`);
    const expiresAt = typeof held[EXPIRES_ATTR] === 'string' ? held[EXPIRES_ATTR] : '';
    if (expiresAt <= utcIso(clockNow())) throw new LockLost(`${owner} has expired; writing nothing more`);
    if (held[DRAINING_ATTR]) throw new LockLost(`${owner}'s ${source} import is draining; writing nothing more`); // spec 9.2
  };

  await assertOwner(); // before the claim: an unreadable call never writes even the checkpoint
  const clock = clockNow();
  const expires = utcIso(new Date(clock.getTime() + context.getRemainingTimeInMillis() + CLAIM_MARGIN_MS));

  const claim = await claimCheckpoint(checkpoints, projectOrSpace, context.awsRequestId, expires, {
    stopped: expiredClaim(checkpoints, projectOrSpace, clock),
  });
  if (claim.needsRepair) await claim.repair(repairer(adapter, wiring.store, claim, assertOwner));

  const result = await importBatch(adapter, wiring.store, projectOrSpace, claim, assertOwner, {
    lastSync,
    checkpointEvery: CHECKPOINT_EVERY,
    shouldStop: () => context.getRemainingTimeInMillis() <= TIME_MARGIN_MS,
    log,
  });
  const sync = result.result;
  let out: WorkerResult;
  if (result.status === 'more') out = { status: 'more' };
  else if (result.status === 'wait') out = { status: 'retry', retryAfterSeconds: result.waitSeconds };
  else if (sync.unreadable > 0) out = { status: 'failed', error: 'ListingUnavailable' };
  else if (!sync.importComplete) out = { status: 'failed', error: 'DocumentReadFailed' };
  else out = { status: 'complete', partial: sync.excluded > 0 };
  log.info(`${IMPORT_BATCH_LOG_EVENT} ${JSON.stringify({
    source, projectOrSpace, ...out, written: sync.written, marked_removed: sync.markedRemoved,
    unread: sync.incomplete, excludedDocuments: sync.excluded, unreadableProjectsOrSpaces: sync.unreadable,
    ...(retry ? { calls: retry.calls, http429: retry.http429, rateRemaining: retry.rateRemaining } : {}),
  })}`);
  return out;
}

/**
 * Repair 1 pair that a stopped writer left in flight (9.1.3): delete the body and its metadata file, and
 * drop the entry. The next listing then sees no stored version and fetches the document again, so the
 * pair is rewritten without the SHA gate.
 */
export function repairer(
  adapter: SourceShape,
  store: ObjectStore,
  claim: CheckpointClaim,
  assertOwner: () => Promise<void>,
): (key: string) => Promise<void> {
  decodeCheckpoint(adapter, stableJson(claim.state));
  return async (key) => {
    await assertOwner();
    await store.delete(key);
    await store.delete(metadataKey(key));
    delete (claim.state.entries as JsonObject | undefined)?.[key];
  };
}
