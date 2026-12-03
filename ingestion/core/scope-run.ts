// The scope run, part A (spec 2.3 steps 2 to 7, 2.8; DR-2, DR-8, DR-11): who may write a scope, and how its
// state file is read and written. Part B (ticket 08) does the batches, the corpus writes and the end of a
// listing with work. Core code: no AWS SDK, no env. S3 is reached only through `StateStorePort`.
//
// - The call checks the source lock (`assertOwner`) at its start and before every state write (RQ-75).
// - The state file's ETag chain fences the scope: every write is `If-Match` on the ETag of the previous
//   write, `If-None-Match: *` for the first. A write that fails in any way (refused, or its answer lost)
//   ends the call with `ScopeOwned`: this call no longer knows the ETag, so it may write nothing more.
// - The lease is taken lazily, in the first state write (DR-2). An unchanged scope costs 1 state read and
//   0 writes. Every normal exit clears the lease in its last state write.
import { ListingUnavailable, ScopeOwned } from './errors.js';
import { stableJson, utcIso } from './formats.js';
import { finish, plan, type Run } from './plan.js';
import type { ListOutcome, Ref, ScopeAdapter } from './scope-adapter.js';
import {
  emptyState, parseState, serializeState,
  type Cursor, type Lease, type ListingKind, type ScopeState, type SourceName,
} from './state.js';

// The log terms (spec 2.11). The first 3 are matched by the importer's metric filters, so each line starts
// with its literal term. `engine-run.ts` re-exports them until ticket 17.
export const EXCLUDED_DOCUMENT_LOG_EVENT = 'RAG_INGEST_HELD_BACK';
export const LISTING_FAILED_LOG_EVENT = 'RAG_INGEST_PROJECT_STALE';
export const IMPORT_BATCH_LOG_EVENT = 'RAG_INGEST_SCOPE_DONE'; // 1 line per call (the scope worker, ticket 12)
/** A call that moved in-flight keys to `refetch` (DR-11). No alarm. */
export const RECOVERED_LOG_EVENT = 'RAG_INGEST_RECOVERED';

/** A lease ends this long after the Lambda's own deadline, so no call outlives its lease (spec 2.8). */
export const LEASE_MARGIN_MS = 60_000;

export interface Logger {
  info(line: string): void;
  error(line: string): void;
}

export const consoleLogger: Logger = {
  info: (line) => console.info(line),
  error: (line) => console.error(line),
};

/** The state file as read: its text and ETag, or `{body: null}` when the scope has none. */
export type StoredState = { readonly body: string; readonly etag: string } | { readonly body: null };

/** The conditional store of the state files (`ingestion/aws/state-store.ts`). */
export interface StateStorePort {
  read(source: SourceName, scope: string): Promise<StoredState>;
  /** `If-Match: etag`, or `If-None-Match: *` when `etag` is `null`. Returns the new ETag; throws when refused. */
  write(source: SourceName, scope: string, body: string, etag: string | null): Promise<string>;
}

/** What 1 call needs. A source fills it with its adapter; nothing here names GitLab or Confluence. */
export interface ScopeRunDeps {
  readonly source: SourceName;
  /** The Lambda request id: the lease's `invocation`. */
  readonly invocation: string;
  readonly states: StateStorePort;
  readonly adapter: ScopeAdapter;
  /** Throws `LockLost` when the source lock changed hands, expired or drains. */
  readonly assertOwner: () => Promise<void>;
  readonly clock: () => Date;
  /** The Lambda's `getRemainingTimeInMillis()`. */
  readonly remainingMs: () => number;
  /** The time margin: the adapter asks it before each source request. */
  readonly shouldStop: () => boolean;
  /** `snapshotCapturedAt` of the source's last complete sync, `null` before the first. Read only on a failed listing. */
  readonly lastGoodSync: () => Promise<string | null>;
  readonly log: Logger;
}

/** What `openScope` and `takeLease` need: the cleanup reuses them with `invocation` `cleanup:<import owner>` (DR-12). */
export type LeaseDeps = Pick<ScopeRunDeps, 'source' | 'invocation' | 'states' | 'assertOwner' | 'clock' | 'remainingMs' | 'log'>;

/** The open state file of 1 scope: the state as last read or written, and its ETag (`null`: no file yet). */
export interface ScopeFile {
  readonly scope: string;
  state: ScopeState;
  etag: string | null;
  /** The size of the file as last read or written: `stateBytes` of the log line (LD-1). */
  bytes: number;
  /** This call holds the lease: it wrote it. */
  leased: boolean;
}

/** The call's answer to ImportSource (`contracts/sync-protocol.contract.json`). */
export type ScopeRunResult =
  | { readonly status: 'more' }
  | { readonly status: 'retry'; readonly retryAfterSeconds: number }
  | { readonly status: 'failed'; readonly error: 'ListingUnavailable' | 'DocumentReadFailed' }
  | { readonly status: 'complete'; readonly partial: boolean };

/** A planned listing with work left: the removals to apply and the refs to fetch, toward `target`. */
export interface Work {
  readonly kind: ListingKind;
  readonly target: Cursor;
  readonly removals: readonly string[];
  readonly pending: readonly Ref[];
}

/**
 * What `startScope` returns: the call's result, or work for part B (ticket 08) under the lease this call
 * holds. `planned` is the state with the plan applied (removed keys gone, `unreadable` cleared). It is not
 * written yet: `file.state` is what the state file holds. Write `planned` only with or after the in-flight
 * write of the removals, or a crash forgets what to remove.
 */
export type Started =
  | { readonly result: ScopeRunResult; readonly stateBytes: number }
  | { readonly work: Work; readonly planned: ScopeState; readonly file: ScopeFile; readonly run: Run };

/** The call event: the scope and the import owner string (`import#<run id>`, the run id of DR-8). */
export interface ScopeRequest {
  readonly scope: string;
  readonly owner: string;
}

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

/** `expiresAt`: now plus the remaining time (the Lambda deadline) plus the margin, rounded up to a second. */
function leaseEnd(deps: LeaseDeps): string {
  const end = deps.clock().getTime() + deps.remainingMs() + LEASE_MARGIN_MS;
  return utcIso(new Date(Math.ceil(end / 1000) * 1000));
}

/** A lease that blocks this call: another invocation's, not past its `expiresAt`. */
const foreignLive = (lease: Lease | null, deps: LeaseDeps): boolean =>
  lease !== null && lease.invocation !== deps.invocation && Date.parse(lease.expiresAt) >= deps.clock().getTime();

/**
 * Read the state file with its ETag. A missing file is an empty state; a bad file throws `StateCorruptError`;
 * a live lease of another invocation throws `ScopeOwned`. A lease past its `expiresAt` is taken over by the
 * next write.
 */
export async function openScope(deps: LeaseDeps, scope: string): Promise<ScopeFile> {
  const stored = await deps.states.read(deps.source, scope);
  if (stored.body === null) return { scope, state: emptyState(deps.source, scope), etag: null, bytes: 0, leased: false };
  const state = parseState(deps.source, scope, stored.body);
  if (foreignLive(state.lease, deps)) {
    throw new ScopeOwned(deps.source, scope, `leased by ${state.lease!.invocation} until ${state.lease!.expiresAt}`);
  }
  return { scope, state, etag: stored.etag, bytes: byteLength(stored.body), leased: false };
}

/** The 1 state write: the owner check, then a write conditional on the previous ETag. */
async function write(deps: LeaseDeps, file: ScopeFile, next: ScopeState): Promise<number> {
  await deps.assertOwner();
  const body = serializeState(next);
  try {
    file.etag = await deps.states.write(deps.source, file.scope, body, file.etag);
  } catch (cause) {
    // Refused (412, 409, 404) or the answer was lost: either way the stored ETag is no longer ours.
    throw new ScopeOwned(deps.source, file.scope, 'state write refused or its answer lost; writing nothing more', { cause });
  }
  file.state = next;
  file.bytes = byteLength(body);
  return file.bytes;
}

/**
 * Take the lease (DR-2): the first state write of the call. It also moves the in-flight keys of a stopped
 * call into `refetch` and logs `RAG_INGEST_RECOVERED` (DR-11). Returns `stateBytes`.
 */
export async function takeLease(deps: LeaseDeps, file: ScopeFile): Promise<number> {
  const { inFlight, refetch } = file.state;
  const next: ScopeState = {
    ...file.state,
    lease: { invocation: deps.invocation, expiresAt: leaseEnd(deps) },
    refetch: [...refetch, ...inFlight.filter((key) => !refetch.includes(key))],
    inFlight: [],
  };
  const bytes = await write(deps, file, next);
  file.leased = true;
  if (inFlight.length > 0) {
    deps.log.info(`${RECOVERED_LOG_EVENT} ${JSON.stringify({ source: deps.source, projectOrSpace: file.scope, refetch: inFlight })}`);
  }
  return bytes;
}

function checkLeased(deps: ScopeRunDeps, file: ScopeFile): void {
  if (!file.leased) throw new Error(`${deps.source} scope ${file.scope}: no lease taken; the lease comes before the first state write`);
}

/** Write the state under the lease this call holds. Returns `stateBytes`. */
export async function saveState(deps: ScopeRunDeps, file: ScopeFile, state: ScopeState): Promise<number> {
  checkLeased(deps, file);
  return write(deps, file, { ...state, lease: file.state.lease });
}

/** The last state write of a normal exit: the state with the lease cleared. Returns `stateBytes`. */
export async function releaseLease(deps: ScopeRunDeps, file: ScopeFile, state: ScopeState = file.state): Promise<number> {
  checkLeased(deps, file);
  const bytes = await write(deps, file, { ...state, lease: null });
  file.leased = false;
  return bytes;
}

/** End the call with `result`, writing `state` with the lease cleared. Takes the lease first when needed. */
async function exit(deps: ScopeRunDeps, file: ScopeFile, state: ScopeState, result: ScopeRunResult): Promise<Started> {
  if (!file.leased) await takeLease(deps, file);
  return { result, stateBytes: await releaseLease(deps, file, state) };
}

/** The listing failed after retries (RQ-37): keep everything, record `unreadable`, alarm ops. */
async function unreadable(deps: ScopeRunDeps, file: ScopeFile, error: ListingUnavailable): Promise<Started> {
  const now = utcIso(deps.clock());
  const old = file.state.unreadable;
  const lastGoodSync = old ? old.lastGoodSync : await deps.lastGoodSync();
  deps.log.error(`${LISTING_FAILED_LOG_EVENT} ${JSON.stringify({ source: deps.source, projectOrSpace: file.scope, reason: error.reason, lastGoodSync })}`);
  const state: ScopeState = { ...file.state, unreadable: { reason: error.reason, since: old ? old.since : now, lastGoodSync } };
  return exit(deps, file, state, { status: 'failed', error: 'ListingUnavailable' });
}

/**
 * Steps 2 to 7 of 1 call: owner check, state read, listing, plan. Returns the call's result when the listing
 * paused, waits, failed, or left nothing to fetch or remove; otherwise the work for part B, under the lease.
 * A call with in-flight keys takes the lease first, so the listing sees them in `refetch`; every other call
 * lists first and takes the lease only when it must write (the Confluence form of step 4, for both sources).
 */
export async function startScope(deps: ScopeRunDeps, request: ScopeRequest): Promise<Started> {
  await deps.assertOwner();
  const file = await openScope(deps, request.scope);
  const run: Run = { id: request.owner, at: utcIso(deps.clock()) };
  if (file.state.inFlight.length > 0) await takeLease(deps, file);

  const saved = file.state.listing;
  if (saved?.stage === 'fetching') {
    if (!file.leased) await takeLease(deps, file);
    return { work: { kind: saved.kind, target: saved.target, removals: [], pending: saved.pending }, planned: file.state, file, run };
  }

  let outcome: ListOutcome;
  try {
    outcome = await deps.adapter.list(file.state, request.scope, saved, deps.shouldStop);
  } catch (error) {
    if (error instanceof ListingUnavailable) return unreadable(deps, file, error);
    throw error;
  }
  if ('paused' in outcome) return exit(deps, file, { ...file.state, listing: outcome.paused }, { status: 'more' });
  if ('wait' in outcome) {
    return exit(deps, file, { ...file.state, listing: outcome.saved }, { status: 'retry', retryAfterSeconds: outcome.wait });
  }

  const planned = plan(file.state, outcome, run);
  const target = outcome.done.target;
  const pending = [...planned.refs, ...planned.retries.map((key) => deps.adapter.retryRef(key))];
  const state: ScopeState = { ...planned.state, unreadable: null };
  if (planned.removals.length > 0 || pending.length > 0) {
    if (!file.leased) await takeLease(deps, file);
    return { work: { kind: outcome.done.kind, target, removals: planned.removals, pending }, planned: state, file, run };
  }
  const finished = finish(state, target, []);
  if (!file.leased && stableJson(finished.state) === stableJson(file.state)) {
    return { result: { status: 'complete', partial: finished.partial }, stateBytes: file.bytes };
  }
  return exit(deps, file, finished.state, { status: 'complete', partial: finished.partial });
}
