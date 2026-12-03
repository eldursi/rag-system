#!/usr/bin/env tsx
// Build the dev Confluence seed: run the hand-written sample pages through the real importer.
//
// Input: `sample-confluence/pages.json` and `sample-confluence/bodies/<id>.html` (page bodies in the style of the
// REST v2 `body-format=export_view`). Each page goes through the production path: `ConfluenceHttpSource.readPage`
// (fed a v2-shaped JSON reply through a fake `fetch`), `ConfluenceAdapter` and `importLocally` (the Lambda's space
// path, in memory). The objects the engine writes under `confluence/` land in `sample-confluence/corpus/` with the
// same keys, so the seed bytes equal what a real sync writes.
//
// Run from the repo root:  pnpm run gen:confluence-samples [--check]
// `--check` writes nothing and exits 1 when `corpus/` differs from the generated output.
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ConfluenceAdapter } from '../ingestion/core/confluence-adapter.js';
import type { ConfluenceSource, PageSummary } from '../ingestion/core/confluence-source.js';
import { PAGE_PREFIX } from '../ingestion/core/confluence-content.js';
import type { ConfluencePage } from '../ingestion/core/confluence-content.js';
import { ConfluenceHttpSource } from '../ingestion/sources/confluence-client.js';
import { filesUnder, importLocally, MemoryObjectStore, sameFiles } from './sample-import.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SAMPLES = join(ROOT, 'sample-confluence');
const CORPUS = join(SAMPLES, 'corpus');

interface SamplePage {
  readonly space: string;
  readonly id: string;
  readonly title: string;
  readonly version: number;
  readonly updated_at: string;
  readonly parent_id: string;
  readonly deprecated: boolean;
}

interface SampleSpec {
  readonly site: string;
  readonly pages: readonly SamplePage[];
}

const slug = (title: string): string => title.replaceAll(' ', '+');

/** The fields of a v2 `GET /pages/{id}?body-format=export_view&include-labels=true` reply that `readPage` reads. */
function reply(p: SamplePage, site: string): Record<string, unknown> {
  const body = readFileSync(join(SAMPLES, 'bodies', `${p.id}.html`), 'utf8');
  return {
    id: p.id,
    title: p.title,
    parentId: p.parent_id || null,
    version: { number: p.version, createdAt: p.updated_at },
    body: { export_view: { value: body, representation: 'export_view' } },
    labels: { results: p.deprecated ? [{ name: 'deprecated' }] : [] },
    _links: { base: site, webui: `/spaces/${p.space}/pages/${p.id}/${slug(p.title)}` },
  };
}

/** A ConfluenceSource over pages.json. Page reads go through the real `ConfluenceHttpSource.readPage`. */
class SampleConfluenceSource implements ConfluenceSource {
  readonly spaces: readonly string[];
  private readonly client: ConfluenceHttpSource;

  constructor(private readonly spec: SampleSpec) {
    this.spaces = [...new Set(spec.pages.map((p) => p.space))];
    const replies = new Map(spec.pages.map((p) => [p.id, reply(p, spec.site)]));
    this.client = new ConfluenceHttpSource({
      baseUrl: spec.site.replace(/\/wiki$/, ''),
      email: 'sample',
      apiToken: 'sample',
      spaces: this.spaces,
      fetch: async (input) => {
        const path = new URL(String(input)).pathname;
        const found = replies.get(/^\/wiki\/api\/v2\/pages\/([^/]+)$/.exec(path)?.[1] ?? '');
        if (!found) throw new Error(`unexpected Confluence call ${path}`);
        return new Response(JSON.stringify(found), { headers: { 'content-type': 'application/json' } });
      },
    });
  }

  async spaceId(space: string): Promise<string> {
    return `sample-${space}`;
  }

  async listSpace(space: string): Promise<readonly PageSummary[]> {
    return this.spec.pages
      .filter((p) => p.space === space)
      .map((p) => ({ space: p.space, pageId: p.id, version: p.version, parentId: p.parent_id, title: p.title, deprecated: p.deprecated }));
  }

  readPage(page: PageSummary): Promise<ConfluencePage | null> {
    return this.client.readPage(page);
  }
}

/** Every object the engine writes under `confluence/`, keyed by its path below that prefix. */
export async function generate(): Promise<Record<string, Buffer>> {
  const spec = JSON.parse(readFileSync(join(SAMPLES, 'pages.json'), 'utf8')) as SampleSpec;
  const store = new MemoryObjectStore();
  const result = await importLocally(new ConfluenceAdapter(new SampleConfluenceSource(spec)), store);
  if (!result.importComplete || result.excluded > 0) {
    throw new Error(`sample export incomplete: excluded=${result.excluded} unreadable=${result.unreadable}`);
  }
  const out: Record<string, Buffer> = {};
  for (const [key, body] of store.objects) {
    if (key.startsWith(PAGE_PREFIX)) out[key.slice(PAGE_PREFIX.length)] = body;
  }
  return out;
}

export async function main(argv: readonly string[]): Promise<number> {
  const objects = await generate();
  const onDisk = filesUnder(CORPUS);
  if (argv.includes('--check')) {
    if (!sameFiles(onDisk, objects)) {
      console.log('sample-confluence/corpus/ is stale: run pnpm run gen:confluence-samples');
      return 1;
    }
    console.log(`sample-confluence/corpus/ matches the importer (${Object.keys(objects).length} objects)`);
    return 0;
  }
  for (const rel of Object.keys(onDisk)) {
    if (!(rel in objects)) unlinkSync(join(CORPUS, rel));
  }
  for (const [rel, body] of Object.entries(objects)) {
    const path = join(CORPUS, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
  console.log(`wrote ${Object.keys(objects).length} objects to sample-confluence/corpus/`);
  return 0;
}

// Run only when this file IS the entry point, so a test can import it without writing the corpus.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
