// Conditional ownership of 1 project's or space's checkpoint, for the import worker and for cleanup of
// removed projects or spaces (spec 9.1).
//
// An existing claim blocks a new call unless the caller proves the earlier call stopped (`expiredClaim`:
// past `expiresAt`, which lies past the Lambda timeout). The keys an interrupted call left in flight must
// be repaired under the new claim before it writes new work. Every write is conditional on the ETag read
// last; the first write of a new checkpoint is conditional on "no object yet" (R4).
import { StateCorruptError } from './engine-state.js';
import { stableJson } from './formats.js';

export type JsonObject = Record<string, unknown>;

/** Another writer changed the checkpoint since this call read it. */
export class CheckpointConflict extends Error {
  constructor(readonly projectOrSpace: string, options?: { cause?: unknown }) {
    super(`checkpoint of ${projectOrSpace} changed under this call`, options);
    this.name = 'CheckpointConflict';
  }
}

/** A project or space is already claimed, or awaits repair. */
export class CheckpointOwned extends Error {
  constructor(readonly projectOrSpace: string) {
    super(`${projectOrSpace} is claimed by another call or awaits repair`);
    this.name = 'CheckpointOwned';
  }
}

/** A claim or checkpoint call with the wrong shape: a malformed stored claim, an empty key, a state holding a claim. */
export class CheckpointInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CheckpointInvalid';
  }
}

export interface StoredCheckpoint {
  readonly body: string | null;
  readonly etag: string | null;
}

/** The conditional store of 1 checkpoint object per project or space (ingestion/aws/checkpoint-store.ts). */
export interface CheckpointStorePort {
  read(projectOrSpace: string): Promise<StoredCheckpoint>;
  /** Writes when the stored ETag equals `etag` (null: no object yet); throws `CheckpointConflict` otherwise. */
  write(projectOrSpace: string, body: string, etag: string | null): Promise<string>;
}

/** The store cleanup needs: it also lists and deletes checkpoints. */
export interface CleanupCheckpointStore extends CheckpointStorePort {
  listProjectsOrSpaces(): AsyncIterable<string>;
  /** Deletes when the stored ETag equals `etag`; throws `CheckpointConflict` otherwise. */
  delete(projectOrSpace: string, etag: string): Promise<void>;
}

export type Stopped = (invocation: string) => Promise<boolean>;

const WHOLE_SECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/**
 * The `stopped` proof of spec 9.1.3: Lambda ends every call at its timeout, and a claim's `expiresAt` lies
 * past that timeout, so a claim past `expiresAt` has no live writer.
 */
export function expiredClaim(store: CheckpointStorePort, projectOrSpace: string, now: Date): Stopped {
  return async (invocation) => {
    const { body } = await store.read(projectOrSpace);
    const claim = ((body ? JSON.parse(body) : {}) as JsonObject).claim as JsonObject | null | undefined;
    const expiresAt = claim?.expiresAt;
    if (typeof expiresAt !== 'string' || !WHOLE_SECONDS.test(expiresAt) || Number.isNaN(Date.parse(expiresAt))) return false;
    return claim!.invocation === invocation && Date.parse(expiresAt) < now.getTime();
  };
}

interface Claim {
  readonly invocation: string;
  readonly expiresAt: string;
  readonly inFlight: readonly string[];
}

const isObject = (v: unknown): v is JsonObject => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonEmptyStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((k) => typeof k === 'string' && k !== '');

function validClaim(raw: unknown): raw is Claim {
  return isObject(raw) && typeof raw.invocation === 'string' && raw.invocation !== ''
    && typeof raw.expiresAt === 'string' && nonEmptyStrings(raw.inFlight);
}

/** Claim 1 project or space. `stopped` must verify that the earlier call has stopped. */
export async function claimCheckpoint(
  store: CheckpointStorePort, projectOrSpace: string, invocation: string, expiresAt: string,
  { stopped }: { stopped?: Stopped } = {},
): Promise<CheckpointClaim> {
  if (!invocation || !expiresAt) throw new CheckpointInvalid('a claim needs an invocation and an expiry');
  const read = await store.read(projectOrSpace);
  let parsed: unknown;
  try {
    parsed = read.body === null ? { version: 1, entries: {} } : JSON.parse(read.body);
  } catch {
    parsed = null;
  }
  if (!isObject(parsed)) {
    // Refuse before any read of the source or any write: an owner restores or deletes the object.
    throw new StateCorruptError(`${projectOrSpace} checkpoint is corrupt; delete it once to rebuild the project or space`);
  }
  const { claim: prior, ...state } = parsed;
  let repairKeys: string[] = [];
  if (prior !== undefined && prior !== null) {
    if (!validClaim(prior)) throw new CheckpointInvalid(`invalid claim in the checkpoint of ${projectOrSpace}`);
    if (!stopped || (await stopped(prior.invocation)) !== true) throw new CheckpointOwned(projectOrSpace);
    repairKeys = [...prior.inFlight];
  }
  const claim: Claim = { invocation, expiresAt, inFlight: repairKeys };
  const etag = await store.write(projectOrSpace, stableJson({ ...state, claim }), read.etag);
  return new CheckpointClaim(store, projectOrSpace, state, claim, etag, repairKeys.length > 0);
}

/** 1 call's claim on 1 checkpoint. After a failed write it is closed: every later write throws. */
export class CheckpointClaim {
  private closed = false;

  constructor(
    private readonly store: CheckpointStorePort,
    readonly projectOrSpace: string,
    public state: JsonObject,
    private claim: Claim,
    private etag: string,
    private repairPending: boolean,
  ) {}

  get needsRepair(): boolean {
    return this.repairPending;
  }

  private async save(state: JsonObject, claim: Claim): Promise<void> {
    if (this.closed) throw new CheckpointConflict(this.projectOrSpace);
    if (!isObject(state) || 'claim' in state) throw new CheckpointInvalid('a checkpoint state must not hold a claim');
    try {
      this.etag = await this.store.write(this.projectOrSpace, stableJson({ ...state, claim }), this.etag);
    } catch (e) {
      this.closed = true;
      throw e;
    }
    this.state = { ...state };
    this.claim = claim;
  }

  /** Repair every interrupted pair (no SHA gate), then record the repair. */
  async repair(repairPair: (key: string) => Promise<void>): Promise<void> {
    if (this.closed) throw new CheckpointConflict(this.projectOrSpace);
    if (!this.repairPending) throw new CheckpointOwned(this.projectOrSpace);
    for (const key of this.claim.inFlight) await repairPair(key);
    await this.save(this.state, { ...this.claim, inFlight: [] });
    this.repairPending = false;
  }

  /** Mark `keys` in flight before their objects change. */
  async beforeWrite(keys: readonly string[]): Promise<void> {
    if (this.repairPending || this.claim.inFlight.length > 0) throw new CheckpointOwned(this.projectOrSpace);
    if (keys.length === 0 || !nonEmptyStrings(keys)) throw new CheckpointInvalid('in-flight keys must be non-empty strings');
    await this.save(this.state, { ...this.claim, inFlight: [...keys] });
  }

  /** Save `state` and clear the in-flight keys: every object they named is written. */
  async checkpoint(state: JsonObject): Promise<void> {
    if (this.repairPending) throw new CheckpointOwned(this.projectOrSpace);
    await this.save(state, { ...this.claim, inFlight: [] });
  }

  /** Save `state` without a claim: the call ends. */
  async finish(state: JsonObject): Promise<void> {
    if (this.repairPending || this.claim.inFlight.length > 0) throw new CheckpointOwned(this.projectOrSpace);
    if (this.closed) throw new CheckpointConflict(this.projectOrSpace);
    if (!isObject(state) || 'claim' in state) throw new CheckpointInvalid('a checkpoint state must not hold a claim');
    try {
      await this.store.write(this.projectOrSpace, stableJson(state), this.etag);
    } finally {
      this.closed = true;
    }
  }

  /** Delete the checkpoint of a removed project or space whose entries are all gone (cleanup's store only). */
  async delete(): Promise<void> {
    const entries = this.state.entries;
    if (this.repairPending || this.claim.inFlight.length > 0 || (isObject(entries) && Object.keys(entries).length > 0)) {
      throw new CheckpointOwned(this.projectOrSpace);
    }
    if (this.closed) throw new CheckpointConflict(this.projectOrSpace);
    try {
      await (this.store as CleanupCheckpointStore).delete(this.projectOrSpace, this.etag);
    } finally {
      this.closed = true;
    }
  }
}
