// The Python decision oracle for the import run: fixtures/oracle/run.json holds, per scenario step, the
// decisions the Python ingestion made (ingestion/oracle/gen_run_oracle.py): the status, the object keys
// written, removed and marked deprecated, the saved state, the source calls and the result counters. This
// test runs the same scenarios through ingestion/core and expects the same decisions. It needs no Python.
// Bytes are not compared (D2).
//
// Where TypeScript deliberately decides otherwise, the step is in TS_DIFFERS with its reason and the
// TypeScript value. A listed step that no longer differs fails, so the list stays true.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { claimCheckpoint } from '../core/checkpoint-claim.js';
import { cleanupRemovedContent } from '../core/cleanup-removed-content.js';
import { ConfluenceAdapter } from '../core/confluence-adapter.js';
import type { PageSummary } from '../core/confluence-source.js';
import { importBatch, type SourceAdapter } from '../core/engine-run.js';
import { ListingUnavailable, MAX_DOCUMENT_BYTES, readableText } from '../core/engine-state.js';
import { GitLabAdapter } from '../core/gitlab-adapter.js';
import { inScope, type SourceDoc } from '../core/gitlab-content.js';
import type { Diff, GitLabFile, GitLabSource, ProjectHead } from '../core/gitlab-source.js';
import { repairer } from '../core/import-worker.js';
import { WaitRequired } from '../core/retry.js';
import { SourceUnavailable, importAll } from './support/runs.js';
import { WEB, blob, confluencePage } from './support/sources.js';
import { RecordingLogger, Store, storedState } from './support/stores.js';

type Json = any;
const ORACLE: Json[] = JSON.parse(readFileSync(new URL('../fixtures/oracle/run.json', import.meta.url), 'utf8'));

/** Steps where TypeScript deliberately decides otherwise: `scenario#step` (from 1) to the reason and the TypeScript value. */
const TS_DIFFERS: Record<string, { reason: string; ts: (python: Json) => Json }> = {};

class Crash extends Error {}

const rawOf = (value: Json): string | Uint8Array => {
  if (typeof value === 'string') return value;
  if (value.big) return 'x'.repeat(MAX_DOCUMENT_BYTES + 1);
  return Uint8Array.from(Buffer.from(value.hex, 'hex'));
};

class MultiGitLab implements GitLabSource {
  readonly projects: readonly string[];
  readonly calls: string[] = [];
  constructor(private readonly spec: Json, private waitAt: string | null) {
    this.projects = spec.scopes;
  }

  inScope(path: string): boolean {
    return inScope(path);
  }

  async head(project: string): Promise<ProjectHead> {
    this.calls.push(`head:${project}`);
    const p = this.spec.projects[project];
    if (p.failing) throw new ListingUnavailable(`GitLab API 503 for ${project}`);
    return { branch: p.branch ?? 'main', sha: p.sha, webUrl: WEB };
  }

  async compare(project: string, from: string, to: string): Promise<readonly Diff[] | null> {
    this.calls.push(`compare:${project}:${from}:${to}`);
    const diffs: Json[] | null = this.spec.projects[project].diffs;
    return diffs === null ? null : diffs.map((d) => ({ oldPath: d.old, newPath: d.new, renamedFile: d.renamed, deletedFile: d.deleted }));
  }

  async listTree(project: string, head: ProjectHead): Promise<readonly GitLabFile[]> {
    this.calls.push(`tree:${project}`);
    return Object.entries<Json>(this.spec.projects[project].files).filter(([path]) => inScope(path)).map(([path, c]) => (
      { repo: project, path, blobId: blob(rawOf(c)), ref: head.branch, webUrl: WEB, commit: head.sha }
    ));
  }

  async readFile(file: GitLabFile): Promise<SourceDoc | null> {
    this.calls.push(`read:${file.repo}:${file.path}`);
    if (this.waitAt === file.path) {
      this.waitAt = null;
      throw new WaitRequired(900);
    }
    const p = this.spec.projects[file.repo];
    if (p.unreadable.includes(file.path) || !(file.path in p.files)) return null; // a compare can name a path the tree no longer has
    const raw = rawOf(p.files[file.path]);
    const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
    const content = readableText(bytes, file.repo, file.path, blob(raw));
    return { path: file.path, repo: file.repo, commitSha: file.commit, content, url: `${WEB}/-/blob/main/${file.path}`, title: file.path, blobId: blob(raw) };
  }
}

class SpecConfluence {
  readonly spaces: readonly string[];
  readonly calls: string[] = [];
  private readonly pages: Record<string, ReturnType<typeof confluencePage>[]>;
  constructor(private readonly spec: Json, private waitAt: string | null) {
    this.spaces = spec.spaces;
    this.pages = Object.fromEntries(Object.entries<Json[]>(spec.pages).map(([space, pages]) => [space, pages.map((p) => confluencePage(p.id, {
      space, version: p.version, parent: p.parent, title: p.title, deprecated: p.deprecated,
      body: p.body === 'TOO_BIG' ? 'x'.repeat(MAX_DOCUMENT_BYTES + 1) : p.body,
    }))]));
  }

  async spaceId(space: string): Promise<string> {
    this.calls.push(`spaceId:${space}`);
    return `id-${space}`;
  }

  async listSpace(space: string): Promise<readonly PageSummary[]> {
    this.calls.push(`list:${space}`);
    if (this.spec.failing.includes(space)) throw new ListingUnavailable('Confluence API 503');
    return (this.pages[space] ?? []).map((p) => (
      { space: p.space, pageId: p.pageId, version: p.version, parentId: p.parentId ?? '', title: p.title, deprecated: p.deprecated ?? false }
    ));
  }

  async readPage(summary: PageSummary) {
    this.calls.push(`read:${summary.space}:${summary.pageId}`);
    if (this.waitAt === summary.pageId) {
      this.waitAt = null;
      throw new WaitRequired(900);
    }
    if (this.spec.unread.includes(summary.pageId)) return null;
    return this.pages[summary.space]!.find((p) => p.pageId === summary.pageId)!;
  }
}

/** The store; a write of `crashOnPut` kills the call after the object was written. */
class OracleStore extends Store {
  crashOnPut: string | null = null;
  override async put(key: string, body: Uint8Array): Promise<void> {
    await super.put(key, body);
    if (key === this.crashOnPut) {
      this.crashOnPut = null;
      throw new Crash(key);
    }
  }
}

const resultOf = (r: Json) => ({
  written: r.written, markedRemoved: r.markedRemoved, importComplete: r.importComplete, incomplete: r.incomplete, excluded: r.excluded, unreadable: r.unreadable,
});

function decisions(store: OracleStore, adapter: SourceAdapter<any>, putsBefore: number, deletesBefore: number): Json {
  let state;
  try {
    state = storedState(store, adapter);
  } catch (e) {
    if (!(e instanceof Error) || e.name !== 'StateCorruptError') throw e;
    state = { entries: new Map(), excluded: new Map(), unreadable: new Map(), cursors: new Map() }; // a corrupt checkpoint has no state to report
  }
  const deprecated = [...store.objects].filter(([key]) => key.endsWith('.metadata.json'))
    .filter(([, body]) => JSON.parse(body).metadataAttributes?.deprecated?.value?.booleanValue).map(([key]) => key);
  const sortedMap = <V>(map: ReadonlyMap<string, V>, pick: (v: V) => unknown) => Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, pick(v)]));
  return {
    puts: [...new Set(store.puts.slice(putsBefore))].sort(),
    deletes: [...new Set(store.deletes.slice(deletesBefore))].sort(),
    objects: [...store.objects.keys()].sort(),
    deprecated: deprecated.sort(),
    entries: [...state.entries.keys()].sort(),
    excluded: sortedMap(state.excluded, (v) => v.reason),
    unreadable: sortedMap(state.unreadable, (v) => v.lastGoodSync),
    cursors: sortedMap(state.cursors, (v) => ({ ...v })),
  };
}

async function runStep(source: string, store: OracleStore, step: Json, number: number): Promise<Json> {
  const src = source === 'gitlab' ? new MultiGitLab(step.gitlab, step.waitAt ?? null) : new SpecConfluence(step.confluence, step.waitAt ?? null);
  const adapter: SourceAdapter<any> = source === 'gitlab' ? new GitLabAdapter(src as MultiGitLab) : new ConfluenceAdapter(src as never);
  store.crashOnPut = step.crashOnPut ?? null;
  const [putsBefore, deletesBefore] = [store.puts.length, store.deletes.length];
  const out: Json = { kind: step.kind, error: null, status: null, waitSeconds: null, result: null, unrepaired: null };
  const lastSync = step.lastSync ?? '';
  try {
    if (step.kind === 'all') {
      out.result = resultOf(await importAll(adapter, store, { lastSync }));
    } else if (step.kind === 'call') {
      const claim = await claimCheckpoint(store.checkpoints, step.scope, `call-${number}`, '2999-01-01T00:00:00Z', { stopped: async () => true });
      if (claim.needsRepair) await claim.repair(repairer(adapter, store, claim, async () => {}));
      const fetched = () => src.calls.filter((c) => c.startsWith('read:')).length;
      const batch = await importBatch(adapter, store, step.scope, claim, async () => {}, {
        lastSync, log: new RecordingLogger(), checkpointEvery: step.checkpointEvery,
        shouldStop: () => step.stopAfter !== undefined && fetched() >= step.stopAfter,
      });
      out.status = batch.status;
      if (batch.status === 'wait') out.waitSeconds = batch.waitSeconds;
      if (batch.status === 'done') out.result = resultOf(batch.result);
    } else if (step.kind === 'cleanup') {
      const done = await cleanupRemovedContent({
        adapter, checkpoints: store.checkpoints, objects: store, assertOwner: async () => {}, limit: step.limit ?? 500, shouldStop: () => false,
        invocation: `cleanup-${number}`, expiresAt: '2999-01-01T00:00:00Z',
      });
      [out.status, out.unrepaired] = [done.status, done.unrepaired];
    } else if (step.kind === 'corrupt') {
      const found = store.checkpoints.objects.get(step.scope)!;
      store.checkpoints.objects.set(step.scope, { body: '{not json', etag: found.etag });
    }
  } catch (e) {
    if (e instanceof SourceUnavailable) out.error = 'SourceUnavailable';
    else if (e instanceof Error && e.name === 'StateCorruptError') out.error = 'StateCorruptError';
    else if (e instanceof Crash) out.error = 'Crash';
    else throw e;
  }
  out.calls = src.calls;
  return { ...out, ...decisions(store, adapter, putsBefore, deletesBefore) };
}

describe('TestRunOracle', () => {
  it('the oracle holds about 30 scenarios', () => {
    expect(ORACLE.length).toBeGreaterThanOrEqual(30);
  });

  for (const scenario of ORACLE) {
    it(scenario.name, async () => {
      const store = new OracleStore();
      for (const [index, step] of (scenario.steps as Json[]).entries()) {
        const id = `${scenario.name}#${index + 1}`;
        const got = await runStep(scenario.source, store, step, index + 1);
        const differs = TS_DIFFERS[id];
        const expected = differs ? differs.ts(scenario.expected[index]) : scenario.expected[index];
        expect(got, id).toEqual(expected);
        if (differs) expect(got, `${id} no longer differs from Python: remove it from TS_DIFFERS`).not.toEqual(scenario.expected[index]);
      }
    });
  }

  it('every TS_DIFFERS entry names a step of the oracle and gives a reason', () => {
    const ids = new Set(ORACLE.flatMap((s) => (s.steps as Json[]).map((_, i) => `${s.name}#${i + 1}`)));
    for (const [id, { reason }] of Object.entries(TS_DIFFERS)) {
      expect(ids.has(id), id).toBe(true);
      expect(reason.length).toBeGreaterThan(20);
    }
  });
});
