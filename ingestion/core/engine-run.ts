// The engine run: 1 bounded part of 1 project or space, under its checkpoint claim (spec 3.1, 9.1).
// `engine-state.ts` holds the pure part (the state format and the checkpoint planner); this file does the
// I/O: it lists, fetches, writes, deletes and saves the state. The rules are in ingestion/common/engine.py.
//
// - A call lists the project or space again. The listing skips every document already saved at its listed
//   version, and a cursor moves only when nothing under it is pending, so a project or space larger than 1
//   call finishes over several calls.
// - The state is saved every `checkpointEvery` fetched documents. A call that stops (the time margin, a
//   crash, a Lambda timeout) keeps every saved document and the next call resumes there.
// - Before every write the engine calls `assertOwner`, which throws when the source lock changed hands.
//   Every step marks its keys in flight under the claim first, so a crash leaves a repairable pair.
// - `shouldStop` is asked after each checkpoint (the time margin). Pending refs stay seen and unread, so
//   nothing is marked removed for them. A `WaitRequired` from the source saves what was fetched and
//   returns `wait`.
import type { CheckpointClaim } from './checkpoint-claim.js';
import {
  decodeCheckpoint, encodeCheckpoint, finishState, listingKey, metadataKey, planCheckpoint, storedKeysUnder, checkDocument,
  ListingUnavailable, PermanentDocumentError,
  type BatchResult, type Changes, type Document, type ExcludedDocument, type ImportCheckpoint, type ImportResult, type SourceShape,
  type UnreadableProjectOrSpace,
} from './engine-state.js';
import { contentSha, stableJson } from './formats.js';
import { markDeprecated } from './metadata.js';
import { WaitRequired } from './retry.js';

export const EXCLUDED_DOCUMENT_LOG_EVENT = 'RAG_INGEST_HELD_BACK'; // matched by the importer's metric filter
export const LISTING_FAILED_LOG_EVENT = 'RAG_INGEST_PROJECT_STALE'; // matched by the importer's metric filter
export const IMPORT_BATCH_LOG_EVENT = 'RAG_INGEST_SCOPE_DONE'; // 1 line per project or space call (import-worker.ts)
/**
 * Save the state after every 200 fetched documents. A timeout can lose at most the documents fetched
 * since the last save. The worker passes its own, smaller step (`CHECKPOINT_EVERY`, import-worker.ts).
 */
export const CHECKPOINT_EVERY_DOCUMENTS = 200;

/** A request the import refuses before it writes: a project or space that is not configured, a wrong event. */
export class ImportRequestInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportRequestInvalid';
  }
}

/** The saved listing of a paused call: JSON the adapter reads back to resume (spec 3.1 `continuation`). */
export type Listing = Record<string, unknown>;

/** What `listDocuments` returns: the changes (null when the listing paused), the listing to save, the wait in seconds. */
export interface Listed<R> {
  readonly changes: Changes<R> | null;
  readonly listing: Listing | null;
  readonly waitSeconds: number;
}

/**
 * A source is an adapter with 2 operations (D-77): `listDocuments` reports which documents of 1 project
 * or space to fetch (`Changes.refs`) and which keys the source proved still exist (`Changes.seenKeys`);
 * it MUST throw rather than return a partial listing, because a key missing from `seenKeys` is marked
 * removed. `fetch` reads 1 document, or returns null when it could not be read (unread: its stored
 * object stays and the import is incomplete).
 */
export interface SourceAdapter<R = unknown> extends SourceShape {
  readonly projectsOrSpaces: readonly string[]; // the allowlisted projects or spaces (ADR-0010)
  /** Throws `ListingUnavailable` when the project or space cannot be listed; the engine then keeps it and marks it unreadable. */
  listDocuments(state: ImportCheckpoint, projectOrSpace: string, listing: Listing | null, shouldStop: () => boolean): Promise<Listed<R>>;
  fetch(ref: R): Promise<Document | null>;
}

export interface ObjectStore {
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, body: Uint8Array): Promise<void>;
  /** Idempotent: deleting a missing key is not an error (a removal marker that runs again). */
  delete(key: string): Promise<void>;
}

/** Log lines. The 3 event names are matched by metric filters, so each line starts with its literal term (R10). */
export interface Logger {
  info(line: string): void;
  error(line: string): void;
}

export const consoleLogger: Logger = {
  info: (line) => console.info(line),
  error: (line) => console.error(line),
};

export interface ImportBatchOptions {
  /** `snapshotCapturedAt` of the last complete sync: the last good sync of a project that becomes unreadable. */
  readonly lastSync?: string;
  readonly checkpointEvery?: number;
  readonly shouldStop?: () => boolean;
  readonly log?: Logger;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

/** Import a bounded part of 1 project or space. The caller acquired the claim and completed any repair first. */
export async function importBatch<R>(
  adapter: SourceAdapter<R>,
  store: ObjectStore,
  projectOrSpace: string,
  claim: CheckpointClaim,
  assertOwner: () => Promise<void>,
  options: ImportBatchOptions = {},
): Promise<BatchResult> {
  const { lastSync = '', checkpointEvery = CHECKPOINT_EVERY_DOCUMENTS, shouldStop = () => false, log = consoleLogger } = options;
  await assertOwner();
  if (!adapter.projectsOrSpaces.includes(projectOrSpace)) {
    throw new ImportRequestInvalid(`project or space is not configured for import: ${projectOrSpace}`);
  }
  if (claim.projectOrSpace !== projectOrSpace) throw new ImportRequestInvalid('claim belongs to another project or space');
  const rawState = stableJson(claim.state);
  const prior = decodeCheckpoint(adapter, rawState);
  const prefix = adapter.documentPrefix(projectOrSpace);
  if ([...prior.entries.keys(), ...prior.excluded.keys()].some((key) => !key.startsWith(prefix))
    || [...prior.cursors.keys()].some((key) => key !== prefix)
    || [...prior.unreadable.keys()].some((key) => key !== projectOrSpace)) {
    throw new ImportRequestInvalid('project or space checkpoint contains another project or space');
  }
  const key = listingKey(adapter, projectOrSpace);
  const rawListingBytes = await store.get(key);
  const rawListing = rawListingBytes !== null && rawListingBytes.byteLength > 0 ? decoder.decode(rawListingBytes) : null;
  let listed: Listed<R>;
  try {
    listed = await listResumable(adapter, prior, projectOrSpace, rawListing, shouldStop);
  } catch (e) {
    if (!(e instanceof WaitRequired)) throw e;
    // Nothing is written yet: the checkpoint stays as it was.
    await claim.finish({ ...claim.state });
    return { status: 'wait', result: scopeResult(null, prior, new Map()), waitSeconds: e.seconds };
  }
  const { changes, listing, waitSeconds: listingWait } = listed;
  if (changes === null) {
    // The listing paused (the time margin or a long Retry-After): save it, process nothing yet.
    await saveListing(store, key, rawListing, listing, assertOwner);
    await claim.finish({ ...claim.state });
    return { status: listingWait > 0 ? 'wait' : 'more', result: scopeResult(null, prior, new Map()), waitSeconds: listingWait };
  }
  // 1 unreadable project or space (D-74) keeps everything; the run stays complete and the commit is partial.
  // Every project or space unreadable is a source outage: ImportSource's completion fails it.
  const unreadable = new Map<string, UnreadableProjectOrSpace>();
  for (const [name, reason] of changes.unreadableProjectsOrSpaces ?? []) {
    unreadable.set(name, stale(log, adapter.name, name, reason, prior.unreadable.get(name)?.lastGoodSync ?? lastSync));
  }
  const run = new Run(adapter, store, changes, prior, unreadable, claim, assertOwner, log);
  const keys = [...changes.refs.keys()];
  let status: BatchResult['status'] = 'done';
  let waitSeconds = 0;
  for (let i = 0; i < keys.length; i += checkpointEvery) {
    const chunk = keys.slice(i, i + checkpointEvery);
    const done: string[] = [];
    try {
      await run.fetch(chunk, done);
    } catch (e) {
      if (!(e instanceof WaitRequired)) throw e;
      status = 'wait';
      waitSeconds = e.seconds;
    }
    await run.checkpoint(status === 'wait' ? done : chunk);
    if (status === 'wait') break;
    if (run.pending.size > 0 && shouldStop()) {
      status = 'more';
      break;
    }
  }
  if (status === 'done') {
    await run.checkpoint([]);
    if (rawListing !== null) {
      // The project or space is complete: its listing is spent.
      await assertOwner();
      await store.delete(key);
    }
  } else {
    // More calls follow: keep the finished listing, so they list nothing again.
    await saveListing(store, key, rawListing, listing, assertOwner);
  }
  await assertOwner();
  await claim.finish(JSON.parse(encodeCheckpoint(run.state)) as Record<string, unknown>);
  return { status, result: scopeResult(run, run.state, unreadable), waitSeconds };
}

async function listResumable<R>(
  adapter: SourceAdapter<R>, prior: ImportCheckpoint, projectOrSpace: string, rawListing: string | null, shouldStop: () => boolean,
): Promise<Listed<R>> {
  try {
    return await adapter.listDocuments(prior, projectOrSpace, rawListing ? (JSON.parse(rawListing) as Listing) : null, shouldStop);
  } catch (e) {
    if (!(e instanceof ListingUnavailable)) throw e;
    const prefix = adapter.documentPrefix(projectOrSpace);
    const cursor = prior.cursors.get(prefix);
    return {
      changes: {
        refs: new Map(),
        seenKeys: storedKeysUnder(prior, [prefix]),
        unreadableProjectsOrSpaces: new Map([[projectOrSpace, e.reason]]),
        cursors: new Map(cursor ? [[prefix, cursor]] : []),
      },
      listing: null,
      waitSeconds: 0,
    };
  }
}

async function saveListing(
  store: ObjectStore, key: string, rawListing: string | null, listing: Listing | null, assertOwner: () => Promise<void>,
): Promise<void> {
  if (listing === null) return;
  const encoded = stableJson(listing);
  if (encoded !== rawListing) { // I1
    await assertOwner();
    await store.put(key, encoder.encode(encoded));
  }
}

function scopeResult(run: Run<unknown> | null, state: ImportCheckpoint, unreadable: ReadonlyMap<string, unknown>): ImportResult {
  if (run === null) {
    return { written: 0, markedRemoved: 0, importComplete: false, incomplete: 0, excluded: state.excluded.size, unreadable: state.unreadable.size };
  }
  return {
    written: run.written,
    markedRemoved: run.markedRemoved,
    importComplete: run.unread.size === 0 && run.pending.size === 0,
    incomplete: run.unread.size,
    excluded: state.excluded.size,
    unreadable: unreadable.size,
  };
}

/**
 * 1 run's progress. Each `checkpoint` is a complete engine step on its own: it plans the documents fetched
 * since the last one against the state saved last (`planCheckpoint`), does the writes and deletes, builds
 * the next state (`finishState`) and saves it. Refs not fetched yet count as seen and unread, so nothing of
 * theirs is marked removed and their project or space keeps its prior cursor.
 */
class Run<R> {
  state: ImportCheckpoint;
  readonly pending: Set<string>;
  readonly unread = new Set<string>();
  written = 0; // bodies written, for the result and the log line
  markedRemoved = 0;
  private documents: Document[] = [];
  private excluded: Map<string, ExcludedDocument>;
  private superseded = new Set<string>(); // held back in this step: their stored version is withdrawn
  private readonly priorCursors: ImportCheckpoint['cursors'];

  constructor(
    private readonly adapter: SourceAdapter<R>,
    private readonly store: ObjectStore,
    private readonly changes: Changes<R>,
    prior: ImportCheckpoint,
    private readonly unreadable: ReadonlyMap<string, UnreadableProjectOrSpace>,
    private readonly claim: CheckpointClaim,
    private readonly assertOwner: () => Promise<void>,
    private readonly log: Logger,
  ) {
    this.priorCursors = prior.cursors;
    this.state = prior;
    this.pending = new Set(changes.refs.keys());
    this.excluded = new Map(prior.excluded);
  }

  /** Fetch `keys`. `done` collects each key handled, so a `WaitRequired` mid-way checkpoints only those. */
  async fetch(keys: readonly string[], done: string[]): Promise<void> {
    for (const key of keys) {
      await this.fetchOne(key);
      done.push(key);
    }
  }

  private async fetchOne(key: string): Promise<void> {
    const version = this.changes.versions?.get(key);
    const held = this.excluded.get(key);
    if (held !== undefined && held.version === version) return; // failed permanently at this version: not fetched again
    let doc: Document | null;
    try {
      doc = await this.adapter.fetch(this.changes.refs.get(key) as R);
      if (doc !== null) checkDocument(doc); // never write what fails or is skipped by the ingestion job
    } catch (e) {
      if (!(e instanceof PermanentDocumentError)) throw e;
      this.excluded.set(key, this.holdBack(key, version || e.version, e));
      this.superseded.add(key);
      return;
    }
    if (doc === null) {
      this.unread.add(key);
    } else {
      this.documents.push(doc);
      this.excluded.delete(key);
    }
  }

  async checkpoint(keys: readonly string[]): Promise<void> {
    for (const key of keys) this.pending.delete(key);
    const plan = planCheckpoint({
      prior: this.state, documents: this.documents, changes: this.changes, unread: this.unread,
      pending: this.pending, excluded: this.excluded, superseded: this.superseded,
    });
    const sync = plan.sync;
    // Every step runs under the claim (spec 9.1): mark the step's keys in flight first.
    await this.assertOwner();
    const inflight = new Set<string>();
    for (const d of sync.docs) if (d.writeBody || d.writeMetadata) inflight.add(d.document.key);
    for (const entry of sync.removalMarkers) inflight.add(entry.key);
    for (const key of plan.withdraw) inflight.add(key);
    if (inflight.size > 0) await this.claim.beforeWrite([...inflight].sort());

    for (const d of sync.docs) {
      const doc = d.document;
      if (d.writeBody) {
        await this.assertOwner();
        await this.store.put(doc.key, encoder.encode(doc.body));
        this.written += 1;
      }
      if (d.writeMetadata) {
        await this.assertOwner();
        await this.store.put(metadataKey(doc.key), encoder.encode(doc.metadataJson));
      }
    }

    // Remove both corpus objects under the document claim.
    for (const entry of sync.removalMarkers) {
      await this.assertOwner();
      await this.store.delete(entry.key);
      await this.assertOwner();
      await this.store.delete(metadataKey(entry.key));
    }
    this.markedRemoved += sync.removalMarkers.length;

    // A stored document whose newer version is held back keeps its object, but its metadata file says
    // `deprecated` (the retrieval filter drops it).
    const withdrawnShas = new Map<string, string | null>();
    for (const key of plan.withdraw) {
      await this.assertOwner();
      withdrawnShas.set(key, await this.markDeprecated(key));
    }

    const state = finishState(plan, this.state, withdrawnShas, this.unreadable, this.changes.cursors ?? new Map(), this.priorCursors);
    const encoded = encodeCheckpoint(state);
    await this.assertOwner();
    await this.claim.checkpoint(JSON.parse(encoded) as Record<string, unknown>);
    this.state = state;
    this.excluded = new Map(plan.excluded);
    this.documents = [];
    this.superseded = new Set();
  }

  /**
   * Set `deprecated: true` in the stored metadata file of `key`; return the SHA of the metadata file now
   * stored, or null when there is none. Unchanged bytes are not rewritten (I1).
   */
  private async markDeprecated(key: string): Promise<string | null> {
    const raw = await this.store.get(metadataKey(key));
    if (raw === null) return null;
    const text = decoder.decode(raw);
    const marked = markDeprecated(text);
    if (marked !== text) await this.store.put(metadataKey(key), encoder.encode(marked));
    return contentSha(marked);
  }

  /** Record 1 held-back document and write its 1 structured log line (alarmed through OpsAlerts). */
  private holdBack(key: string, version: string, e: PermanentDocumentError): ExcludedDocument {
    this.log.error(`${EXCLUDED_DOCUMENT_LOG_EVENT} ${JSON.stringify({
      source: this.adapter.name, projectOrSpace: e.projectOrSpace, path: e.path, reason: e.reason,
    })}`);
    return { key, version, reason: e.reason, projectOrSpace: e.projectOrSpace, path: e.path };
  }
}

/** Record 1 unreadable project or space and write its 1 structured log line (alarmed through OpsAlerts). */
function stale(log: Logger, source: string, projectOrSpace: string, reason: string, lastGoodSync: string): UnreadableProjectOrSpace {
  log.error(`${LISTING_FAILED_LOG_EVENT} ${JSON.stringify({ source, projectOrSpace, reason, lastGoodSync })}`);
  return { projectOrSpace, reason, lastGoodSync };
}
