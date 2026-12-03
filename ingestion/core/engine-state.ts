// The pure part of the shared ingestion engine (D-50): the engine's types, the hold-back checks, the
// sync state format and the checkpoint planner. No I/O here. The engine run that fetches, writes and
// saves (`importBatch`) builds on it (ticket 04). The rules below are the ones in
// ingestion/common/engine.py; read its top comment for the whole sync.
//
// - Write gate (I1): a body or metadata file is written only when its SHA changed.
// - Removal markers: a stored key that the listing no longer reports is marked removed, even in an
//   incomplete run. An unread or pending key is never marked removed.
// - Held back: a body over 1 MB, not UTF-8, or a metadata file that is malformed or over the budget.
//   A stored document whose newer version is held back is withdrawn (`deprecated: true`).
// - Cursor rule: a project or space takes its new cursor only when no key under it is unread or pending.
import { contentSha, stableJson } from './formats.js';
import { checkBudget } from './metadata.js';

export const METADATA_SUFFIX = '.metadata.json';
export const MAX_DOCUMENT_BYTES = 1024 * 1024; // a larger document is held back
export const BODY_OVER_CAP = 'over 1 MB'; // the hold-back reason for a larger body
export const NOT_UTF8 = 'not UTF-8';
export const CHECKPOINT_VERSION = 1;

/**
 * A document that fails the same way until it changes. `fetch` throws it; the engine holds back the
 * document instead of retrying it every run.
 */
export class PermanentDocumentError extends Error {
  constructor(
    readonly reason: string,
    readonly projectOrSpace: string,
    readonly path: string,
    // The change token read with the document (a GitLab blob id), used when the listing did not report
    // one (a compare lists paths only).
    readonly version = '',
  ) {
    super(`${projectOrSpace}/${path}: ${reason}`);
    this.name = 'PermanentDocumentError';
  }
}

/** Stored sync state that cannot safely drive removal markers: the run stops before it asks the source anything. */
export class StateCorruptError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StateCorruptError';
  }
}

/** A source client could not read 1 project or space after retries. The engine keeps it and marks it unreadable. */
export class ListingUnavailable extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'ListingUnavailable';
  }
}

const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** Decode 1 document, or throw `PermanentDocumentError` (over 1 MB, or not UTF-8). */
export function readableText(raw: Uint8Array, projectOrSpace: string, path: string, version = ''): string {
  if (raw.byteLength > MAX_DOCUMENT_BYTES) throw new PermanentDocumentError(BODY_OVER_CAP, projectOrSpace, path, version);
  try {
    return UTF8.decode(raw);
  } catch {
    throw new PermanentDocumentError(NOT_UTF8, projectOrSpace, path, version);
  }
}

/** One fetched document, rendered and ready to write. */
export interface Document {
  readonly key: string; // object key of the body; also the document's key in the sync state
  readonly body: string; // Markdown (GitLab) or HTML (Confluence), written as UTF-8
  readonly metadataJson: string; // the `<key>.metadata.json` text
  readonly version: string; // the source's change token, kept in the sync state
  readonly label: string; // the source's own name for the document
  readonly parent: string; // the source's parent of the document (Confluence parent page id)
  readonly projectOrSpace: string; // GitLab project or Confluence space, for a held-back document
  readonly path: string; // GitLab file path or Confluence page id, for a held-back document
}

/**
 * Throw `PermanentDocumentError` for a body over 1 MB, or a metadata file that is malformed or over
 * the budget (`checkBudget`), whatever the source.
 */
export function checkDocument(doc: Document): void {
  const reason = Buffer.byteLength(doc.body, 'utf8') > MAX_DOCUMENT_BYTES ? BODY_OVER_CAP : checkBudget(doc.metadataJson);
  if (reason !== null) throw new PermanentDocumentError(reason, doc.projectOrSpace, doc.path, doc.version);
}

/** A stored cursor: the source's string fields (GitLab `defaultBranch` and `sha`, Confluence `spaceId`). */
export type Cursor = Readonly<Record<string, string>>;

/** What the listing of 1 project or space found. `refs` maps an object key to what `fetch` needs. */
export interface Changes<R = unknown> {
  readonly refs: ReadonlyMap<string, R>;
  readonly seenKeys: ReadonlySet<string>;
  /** The change token per ref, known before fetching. A held-back document with an unchanged token is not fetched. */
  readonly versions?: ReadonlyMap<string, string>;
  /** Projects or spaces that could not be listed: name to reason. Their stored keys are in `seenKeys`. */
  readonly unreadableProjectsOrSpaces?: ReadonlyMap<string, string>;
  /** The new cursor per key prefix. A project or space absent here loses its stored cursor. */
  readonly cursors?: ReadonlyMap<string, Cursor>;
}

/** The stored state of 1 document: its write-gate SHAs, change token, label and parent. */
export interface StateEntry {
  readonly key: string;
  readonly bodySha: string;
  readonly metadataSha: string;
  readonly version: string;
  readonly label: string;
  readonly parent: string;
}

/** A document that failed permanently at `version` (blob id or page version). */
export interface ExcludedDocument {
  readonly key: string;
  readonly version: string;
  readonly reason: string;
  readonly projectOrSpace: string;
  readonly path: string;
}

/** A project or space that could not be listed; its documents are kept as they were. */
export interface UnreadableProjectOrSpace {
  readonly projectOrSpace: string;
  readonly reason: string;
  readonly lastGoodSync: string; // `utcIso` time of the last good sync; "" when unknown
}

/** What the last checkpoint left, keyed by object key (entries, excluded), name (unreadable) or key prefix (cursors). */
export interface ImportCheckpoint {
  readonly entries: ReadonlyMap<string, StateEntry>;
  readonly excluded: ReadonlyMap<string, ExcludedDocument>;
  readonly unreadable: ReadonlyMap<string, UnreadableProjectOrSpace>;
  readonly cursors: ReadonlyMap<string, Cursor>;
}

export const emptyCheckpoint = (): ImportCheckpoint =>
  ({ entries: new Map(), excluded: new Map(), unreadable: new Map(), cursors: new Map() });

/** The one result type for every source. */
export interface ImportResult {
  readonly written: number; // document bodies (re)written
  readonly markedRemoved: number;
  readonly importComplete: boolean;
  readonly incomplete: number; // listed documents left unread (kept at their stored state)
  readonly excluded: number; // documents held back after this run
  readonly unreadable: number; // projects or spaces that could not be listed (kept; the run stays complete)
}

/**
 * 1 call for 1 project or space: `done`, `more` (time margin reached, refs still pending) or `wait`
 * (the source asked for a wait longer than the call can sleep).
 */
export interface BatchResult {
  readonly status: 'done' | 'more' | 'wait';
  readonly result: ImportResult;
  readonly waitSeconds: number;
}

/** What the sync state format needs to know about a source. The source adapter (ticket 04) has these fields. */
export interface SourceShape {
  readonly name: string; // the source name and the lock key suffix
  readonly checkpointPrefix: string; // the source's state folder, outside every indexed prefix
  readonly keyPrefix: string; // every object key of the source starts with it, for example "gitlab/"
  readonly cursorFields: readonly string[]; // the non-empty string fields of every stored cursor
  readonly optionalCursorFields: readonly string[]; // string fields a stored cursor may also hold
  /** The key prefix of a project's or space's documents, ending in "/"; also its cursor key. */
  documentPrefix(projectOrSpace: string): string;
}

/**
 * The stored document and held-back keys under any of `prefixes`: what a listing keeps for an
 * unreadable or unchanged project or space. Each prefix ends with "/", so `team/a/` never matches `team/ab/`.
 */
export function storedKeysUnder(state: ImportCheckpoint, prefixes: readonly string[]): ReadonlySet<string> {
  return new Set([...state.entries.keys(), ...state.excluded.keys()].filter((k) => prefixes.some((p) => k.startsWith(p))));
}

/**
 * The saved sync state, the same layout for every source. Sorted, compact JSON, so the same state
 * gives the same text (I1). The held-back and unreadable records are absent when empty.
 */
export function encodeCheckpoint(state: ImportCheckpoint): string {
  const payload: Record<string, unknown> = {
    version: CHECKPOINT_VERSION,
    entries: Object.fromEntries([...state.entries.values()].map((e) => [e.key, {
      body_sha: e.bodySha, metadata_sha: e.metadataSha, version: e.version, label: e.label, parent: e.parent,
    }])),
    cursors: Object.fromEntries(state.cursors),
  };
  if (state.excluded.size > 0) {
    payload.excluded = Object.fromEntries([...state.excluded.values()].map((q) => [q.key, {
      version: q.version, reason: q.reason, projectOrSpace: q.projectOrSpace, path: q.path,
    }]));
  }
  if (state.unreadable.size > 0) {
    payload.unreadable = Object.fromEntries([...state.unreadable.values()].map((s) => [s.projectOrSpace, {
      reason: s.reason, lastGoodSync: s.lastGoodSync,
    }]));
  }
  return stableJson(payload);
}

type JsonObject = Record<string, unknown>;
const isObject = (v: unknown): v is JsonObject => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `record` is an object whose `fields` are all strings (and not empty when `nonEmpty`). */
const strings = (record: unknown, fields: Iterable<string>, nonEmpty: boolean): record is JsonObject =>
  isObject(record) && [...fields].every((f) => typeof record[f] === 'string' && (!nonEmpty || record[f] !== ''));

function objectField(payload: JsonObject, name: string): JsonObject {
  const value = name in payload ? payload[name] : {};
  if (!isObject(value)) throw new Error(`${name} is not an object`);
  return value;
}

function entryOf(source: SourceShape, key: string, raw: unknown): StateEntry {
  if (!key.startsWith(source.keyPrefix)) throw new Error(`entry ${key} is outside the source prefix`);
  if (!strings(raw, ['body_sha', 'metadata_sha'], true) || !strings(raw, ['version', 'label', 'parent'], false)) {
    throw new Error(`entry ${key} is missing a string field`);
  }
  const r = raw as Record<string, string>;
  return { key, bodySha: r.body_sha!, metadataSha: r.metadata_sha!, version: r.version!, label: r.label!, parent: r.parent! };
}

function cursorOf(source: SourceShape, prefix: string, raw: unknown): Cursor {
  if (!prefix.startsWith(source.keyPrefix) || !prefix.endsWith('/')) {
    throw new Error(`cursor ${prefix} is not a project or space prefix of the source`);
  }
  const fields = isObject(raw) ? Object.keys(raw) : [];
  const optional = fields.filter((f) => source.optionalCursorFields.includes(f));
  const unknown = fields.filter((f) => !source.cursorFields.includes(f) && !optional.includes(f));
  if (!strings(raw, source.cursorFields, true) || !strings(raw, optional, false) || unknown.length > 0) {
    throw new Error(`cursor ${prefix} has an invalid field`);
  }
  return { ...(raw as Record<string, string>) };
}

function excludedOf(key: string, raw: unknown): ExcludedDocument {
  if (!strings(raw, ['version', 'reason', 'projectOrSpace', 'path'], false)) throw new Error(`invalid held-back record for ${key}`);
  const r = raw as Record<string, string>;
  return { key, version: r.version!, reason: r.reason!, projectOrSpace: r.projectOrSpace!, path: r.path! };
}

function unreadableOf(projectOrSpace: string, raw: unknown): UnreadableProjectOrSpace {
  if (!strings(raw, ['reason', 'lastGoodSync'], false)) throw new Error(`invalid unreadable record for ${projectOrSpace}`);
  const r = raw as Record<string, string>;
  return { projectOrSpace, reason: r.reason!, lastGoodSync: r.lastGoodSync! };
}

/**
 * Read what `encodeCheckpoint` wrote; `null` is a first run. Anything else that does not parse
 * (another format version, a key outside the source's prefix, a malformed record) throws
 * `StateCorruptError`: treating it as empty would forget what to mark removed. To start again, delete
 * the state object once.
 */
export function decodeCheckpoint(source: SourceShape, raw: string | Uint8Array | null): ImportCheckpoint {
  if (raw === null) return emptyCheckpoint();
  try {
    const payload: unknown = JSON.parse(typeof raw === 'string' ? raw : UTF8.decode(raw));
    if (!isObject(payload) || payload.version !== CHECKPOINT_VERSION) throw new Error('unsupported shape or version');
    if ('quarantined' in payload) {
      // An older release stored the held-back documents under this name. Reading the state without
      // them would lose the record, so refuse it: delete the state object once.
      throw new Error("the held-back documents are stored under the old name 'quarantined'");
    }
    const rawExcluded = objectField(payload, 'excluded');
    if (Object.keys(rawExcluded).some((key) => !key.startsWith(source.keyPrefix))) {
      throw new Error('a held-back key is outside the source prefix');
    }
    return {
      entries: new Map(Object.entries(objectField(payload, 'entries')).map(([k, e]) => [k, entryOf(source, k, e)])),
      excluded: new Map(Object.entries(rawExcluded).map(([k, q]) => [k, excludedOf(k, q)])),
      unreadable: new Map(Object.entries(objectField(payload, 'unreadable')).map(([k, s]) => [k, unreadableOf(k, s)])),
      cursors: new Map(Object.entries(objectField(payload, 'cursors')).map(([k, c]) => [k, cursorOf(source, k, c)])),
    };
  } catch (e) {
    throw new StateCorruptError(`${source.name} sync state is corrupt (${(e as Error).message}); refusing to sync`, { cause: e });
  }
}

/** Bedrock S3 connector convention: the metadata file is "<object-key>.metadata.json". */
export const metadataKey = (key: string): string => key + METADATA_SUFFIX;

/** Every key the engine writes is a Markdown or HTML body, a JSON metadata file or the JSON sync state. */
export function contentTypeFor(key: string): string {
  if (key.toLowerCase().endsWith('.md')) return 'text/markdown; charset=utf-8';
  if (key.endsWith('.html')) return 'text/html; charset=utf-8';
  if (key.endsWith('.json')) return 'application/json';
  throw new Error(`no content type for ${key}: the engine writes only .md, .html and .json objects`);
}

/**
 * A project's or space's saved listing: beside the checkpoints, outside every indexed prefix. It is
 * large (every listed file), so it is written only when a call pauses, never at each checkpoint.
 */
export const listingKey = (source: SourceShape, projectOrSpace: string): string =>
  `${source.checkpointPrefix}listings/${encodeURIComponent(projectOrSpace)}.json`;

/** The write decision for 1 fetched document (I1: write only bytes that changed). */
export interface DocPlan {
  readonly document: Document;
  readonly bodySha: string;
  readonly metadataSha: string;
  readonly writeBody: boolean;
  readonly writeMetadata: boolean;
}

/** Everything 1 checkpoint writes or deletes, decided before any write. */
export interface SyncPlan {
  readonly docs: readonly DocPlan[];
  readonly removalMarkers: readonly StateEntry[];
}

/** What 1 checkpoint writes and keeps, decided before any write (`planCheckpoint`). */
export interface CheckpointPlan {
  readonly sync: SyncPlan;
  readonly seen: ReadonlySet<string>; // keys that still exist: never marked removed
  readonly held: ReadonlySet<string>; // unread or not fetched yet: their project or space keeps its prior cursor
  readonly excluded: ReadonlyMap<string, ExcludedDocument>; // the held-back records the next state keeps
  readonly withdraw: readonly string[]; // stored documents whose newer version is held back, sorted
}

/** Decide what to write and what to mark removed. A key fetched twice keeps its last document. */
function planSync(documents: readonly Document[], prior: ImportCheckpoint, seen: ReadonlySet<string>): SyncPlan {
  const byKey = new Map<string, DocPlan>();
  for (const document of documents) {
    const bodySha = contentSha(document.body);
    const metadataSha = contentSha(document.metadataJson);
    const entry = prior.entries.get(document.key);
    byKey.set(document.key, {
      document, bodySha, metadataSha,
      writeBody: entry === undefined || entry.bodySha !== bodySha,
      writeMetadata: entry === undefined || entry.metadataSha !== metadataSha,
    });
  }
  const removalMarkers = [...prior.entries.entries()].filter(([k]) => !seen.has(k)).map(([, e]) => e);
  return { docs: [...byKey.values()], removalMarkers };
}

export interface CheckpointInput<R = unknown> {
  /** The state saved last. */
  readonly prior: ImportCheckpoint;
  /** Documents fetched since the last checkpoint. */
  readonly documents: readonly Document[];
  readonly changes: Changes<R>;
  /** Keys fetched as unread. */
  readonly unread: Iterable<string>;
  /** Refs not fetched yet. */
  readonly pending: Iterable<string>;
  /** Every held-back record so far. */
  readonly excluded: ReadonlyMap<string, ExcludedDocument>;
  /** Keys held back since the last checkpoint. */
  readonly superseded: Iterable<string>;
}

/**
 * Plan 1 checkpoint of a run against the state saved last. Seen: a key the listing saw, an unread or
 * pending key, and a held-back record that the listing listed or saw, or that sits in an unreadable
 * project or space. Every other stored key is marked removed and every other held-back record is
 * dropped. A superseded key that is stored and seen is withdrawn (`deprecated` metadata).
 */
export function planCheckpoint<R>(input: CheckpointInput<R>): CheckpointPlan {
  const { prior, changes, excluded } = input;
  const held = new Set([...input.unread, ...input.pending]);
  const unreadableScopes = changes.unreadableProjectsOrSpaces ?? new Map<string, string>();
  // A held-back record the listing saw is in `seenKeys` already; 1 it listed as a ref (its token
  // unchanged, so not fetched) or 1 in an unreadable project or space is added here.
  const seen = new Set([...changes.seenKeys, ...held]);
  for (const [key, record] of excluded) {
    if (changes.refs.has(key) || unreadableScopes.has(record.projectOrSpace)) seen.add(key);
  }
  return {
    sync: planSync(input.documents, prior, seen),
    seen,
    held,
    excluded: new Map([...excluded].filter(([key]) => seen.has(key))),
    withdraw: [...new Set(input.superseded)].filter((k) => prior.entries.has(k) && seen.has(k)).sort(),
  };
}

/**
 * The full state saved after a checkpoint.
 *
 * Entries: each fetched document's new entry; a seen but unfetched document keeps its stored entry; a
 * key marked removed is dropped. A withdrawn key keeps its entry, with the metadata SHA from
 * `withdrawnShas` (null: no metadata file stored, the old SHA stays). Cursors: a project's or space's
 * new cursor from `cursors`, unless a held key is under its prefix: then its cursor from the run start
 * (`priorCursors`), or none.
 */
export function finishState(
  plan: CheckpointPlan,
  prior: ImportCheckpoint,
  withdrawnShas: ReadonlyMap<string, string | null>,
  unreadable: ReadonlyMap<string, UnreadableProjectOrSpace>,
  cursors: ReadonlyMap<string, Cursor>,
  priorCursors: ReadonlyMap<string, Cursor>,
): ImportCheckpoint {
  const entries = new Map<string, StateEntry>();
  for (const d of plan.sync.docs) {
    const doc = d.document;
    entries.set(doc.key, {
      key: doc.key, bodySha: d.bodySha, metadataSha: d.metadataSha, version: doc.version, label: doc.label, parent: doc.parent,
    });
  }
  for (const key of plan.seen) {
    const entry = prior.entries.get(key);
    if (!entries.has(key) && entry !== undefined) entries.set(key, entry);
  }
  for (const key of plan.withdraw) {
    const entry = prior.entries.get(key)!;
    entries.set(key, { ...entry, metadataSha: withdrawnShas.get(key) || entry.metadataSha });
  }
  const nextCursors = new Map<string, Cursor>();
  for (const [prefix, cursor] of cursors) {
    if (![...plan.held].some((k) => k.startsWith(prefix))) nextCursors.set(prefix, { ...cursor });
    else if (priorCursors.has(prefix)) nextCursors.set(prefix, priorCursors.get(prefix)!);
  }
  return { entries, excluded: new Map(plan.excluded), unreadable: new Map(unreadable), cursors: nextCursors };
}
