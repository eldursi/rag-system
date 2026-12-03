// In-memory engine ports: the object store and the checkpoint store (zero AWS, ADR-0013). The TypeScript
// twin of stores.py. Objects are kept as text, because the engine writes only UTF-8 text.
import { CheckpointConflict, type CheckpointStorePort, type CleanupCheckpointStore, type StoredCheckpoint } from '../../core/checkpoint-claim.js';
import {
  contentTypeFor, decodeCheckpoint, emptyCheckpoint, encodeCheckpoint,
  type Cursor, type ExcludedDocument, type ImportCheckpoint, type SourceShape, type StateEntry, type UnreadableProjectOrSpace,
} from '../../core/engine-state.js';
import type { Logger, ObjectStore } from '../../core/engine-run.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The engine's `ObjectStore`. `puts` and `deletes` record keys in order. */
export class Store implements ObjectStore {
  readonly checkpoints = new ScopeCheckpoints(); // the per-project-or-space checkpoint port, separate as in the Lambda
  objects = new Map<string, string>();
  puts: string[] = [];
  deletes: string[] = [];

  async get(key: string): Promise<Uint8Array | null> {
    const text = this.objects.get(key);
    return text === undefined ? null : encoder.encode(text);
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    contentTypeFor(key); // the S3 store needs one for every key the engine writes
    this.objects.set(key, decoder.decode(body));
    this.puts.push(key);
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
    this.deletes.push(key);
  }

  text(key: string): string | undefined {
    return this.objects.get(key);
  }

  has(key: string): boolean {
    return this.objects.has(key);
  }

  /** The object keys that end with `suffix`. */
  keysEndingWith(suffix: string): string[] {
    return [...this.objects.keys()].filter((k) => k.endsWith(suffix));
  }
}

/** `CheckpointStore` in memory: 1 conditional object per project or space; the ETag is the write count. */
export class ScopeCheckpoints implements CleanupCheckpointStore {
  objects = new Map<string, { body: string; etag: string }>();
  writes = 0;

  async read(projectOrSpace: string): Promise<StoredCheckpoint> {
    const found = this.objects.get(projectOrSpace);
    return { body: found?.body ?? null, etag: found?.etag ?? null };
  }

  async write(projectOrSpace: string, body: string, etag: string | null): Promise<string> {
    if ((this.objects.get(projectOrSpace)?.etag ?? null) !== etag) throw new CheckpointConflict(projectOrSpace);
    this.writes += 1;
    this.objects.set(projectOrSpace, { body, etag: String(this.writes) });
    return String(this.writes);
  }

  async *listProjectsOrSpaces(): AsyncGenerator<string> {
    yield* [...this.objects.keys()].sort();
  }

  async delete(projectOrSpace: string, etag: string): Promise<void> {
    if (this.objects.get(projectOrSpace)?.etag !== etag) throw new CheckpointConflict(projectOrSpace);
    this.objects.delete(projectOrSpace);
  }
}

/** Every checkpoint that `shape`'s source saved in `store`, merged into 1 state for assertions. */
export function storedState(store: Store, shape: SourceShape): ImportCheckpoint {
  const entries = new Map<string, StateEntry>();
  const excluded = new Map<string, ExcludedDocument>();
  const unreadable = new Map<string, UnreadableProjectOrSpace>();
  const cursors = new Map<string, Cursor>();
  for (const { body } of store.checkpoints.objects.values()) {
    const part = decodeCheckpoint(shape, body);
    for (const [k, v] of part.entries) entries.set(k, v);
    for (const [k, v] of part.excluded) excluded.set(k, v);
    for (const [k, v] of part.unreadable) unreadable.set(k, v);
    for (const [k, v] of part.cursors) cursors.set(k, v);
  }
  return { ...emptyCheckpoint(), entries, excluded, unreadable, cursors };
}

/** Write `state` as the per-scope checkpoints of `scopes` (a test setting a prior state). */
export function saveState(store: Store, shape: SourceShape, scopes: readonly string[], state: ImportCheckpoint): void {
  const only = <V>(map: ReadonlyMap<string, V>, keep: (k: string) => boolean) => new Map([...map].filter(([k]) => keep(k)));
  for (const scope of scopes) {
    const prefix = shape.documentPrefix(scope);
    const part: ImportCheckpoint = {
      entries: only(state.entries, (k) => k.startsWith(prefix)),
      excluded: only(state.excluded, (k) => k.startsWith(prefix)),
      unreadable: only(state.unreadable, (k) => k === scope),
      cursors: only(state.cursors, (k) => k === prefix),
    };
    store.checkpoints.writes += 1;
    store.checkpoints.objects.set(scope, { body: encodeCheckpoint(part), etag: `set-${store.checkpoints.writes}` });
  }
}

/** Every stored checkpoint, joined: for text-level checks such as "no heldBack record". */
export const checkpointText = (store: Store): string => [...store.checkpoints.objects.values()].map((o) => o.body).join('');

/** A logger that records its lines: the TypeScript twin of `assertLogs`. */
export class RecordingLogger implements Logger {
  readonly lines: { level: 'info' | 'error'; text: string }[] = [];
  info(text: string): void {
    this.lines.push({ level: 'info', text });
  }

  error(text: string): void {
    this.lines.push({ level: 'error', text });
  }

  errors(): string[] {
    return this.lines.filter((l) => l.level === 'error').map((l) => l.text);
  }

  /** The JSON after the first line that starts with `event`. */
  payload(event: string): Record<string, unknown> {
    const line = this.lines.find((l) => l.text.startsWith(`${event} `));
    if (!line) throw new Error(`no ${event} line in ${JSON.stringify(this.lines)}`);
    return JSON.parse(line.text.slice(event.length + 1)) as Record<string, unknown>;
  }
}

/** 1 conditional checkpoint object for 1 project or space; the ETag is the write count. */
export class SingleCheckpoint implements CheckpointStorePort {
  body: string | null = null;
  etag: string | null = null;
  revision = 0;

  async read(): Promise<StoredCheckpoint> {
    return { body: this.body, etag: this.etag };
  }

  async write(projectOrSpace: string, body: string, etag: string | null): Promise<string> {
    if (etag !== this.etag) throw new CheckpointConflict(projectOrSpace);
    this.revision += 1;
    this.body = body;
    this.etag = String(this.revision);
    return this.etag;
  }

  /** The stored checkpoint as parsed JSON. */
  state(): Record<string, any> {
    return JSON.parse(this.body!) as Record<string, any>;
  }
}
