#!/usr/bin/env tsx
// Build the dev GitLab seed metadata files: run the sample pages through the real importer.
//
// Input: `sample-corpus/**/*.md`. Each page declares `title:`, an optional `identifiers:`, a `status: deprecated`
// where it applies, and a `date:` in front matter, as a GitLab author would. Each page goes through the production
// path: `GitLabHttpSource` (fed GitLab-shaped JSON replies through a fake `fetch`), `GitLabAdapter` and
// `importLocally` (the Lambda's project path, in memory). The `.metadata.json` objects the engine writes for
// project `meridian/handbook` land next to each page as `<page>.md.metadata.json`, so the seed metadata files equal
// what a real sync writes. The seed deploys the `.md` files as they are.
//
// Run from the repo root:  pnpm run gen:seed-metadata [--check]
// `--check` writes nothing and exits 1 when a committed metadata file differs from the generated output.
import { unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GitLabAdapter } from '../ingestion/core/gitlab-adapter.js';
import { METADATA_SUFFIX } from '../ingestion/core/engine-state.js';
import { s3KeyFor } from '../ingestion/core/gitlab-content.js';
import { GitLabHttpSource } from '../ingestion/sources/gitlab-client.js';
import { quote } from '../ingestion/sources/http.js';
import { filesUnder, importLocally, MemoryObjectStore, sameFiles } from './sample-import.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CORPUS = join(ROOT, 'sample-corpus');
// The seed deploys sample-corpus/<path> under gitlab/<PROJECT>/<path> (infra SeedCorpus), so the citation URL uses
// the same project.
const GITLAB = 'https://gitlab.example.com';
const PROJECT = 'meridian/handbook';
const SEED_COMMIT = 'seed0000000000000000000000000000000000000';

/** The GitLab REST answers for `pages`: the 4 calls a fresh import makes. Any other call is a bug in this script. */
function seedFetch(pages: ReadonlyMap<string, Buffer>): typeof fetch {
  const pid = quote(PROJECT);
  const files = `/projects/${pid}/repository/files/`;
  const reply = (body: unknown): Response => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  return async (input) => {
    const url = new URL(String(input));
    const path = url.pathname.slice('/api/v4'.length);
    if (path === `/projects/${pid}`) return reply({ default_branch: 'main', web_url: `${GITLAB}/${PROJECT}` });
    if (path === `/projects/${pid}/repository/branches/main`) return reply({ commit: { id: SEED_COMMIT } });
    if (path === `/projects/${pid}/repository/tree`) {
      return reply([...pages.keys()].map((rel) => ({ type: 'blob', path: rel, id: `seed-${rel}` })));
    }
    if (path.startsWith(files)) {
      const rel = decodeURIComponent(path.slice(files.length));
      const body = pages.get(rel);
      if (!body) throw new Error(`unexpected GitLab file ${rel}`);
      return reply({ content: body.toString('base64'), last_commit_id: SEED_COMMIT, blob_id: `seed-${rel}` });
    }
    throw new Error(`unexpected GitLab call ${path}`);
  };
}

function samplePages(): Map<string, Buffer> {
  const all = filesUnder(CORPUS);
  return new Map(Object.keys(all).filter((rel) => rel.endsWith('.md')).sort().map((rel) => [rel, all[rel]!]));
}

/** Every metadata file the engine writes for the sample pages, keyed by its path below `sample-corpus/`. */
export async function generate(): Promise<Record<string, Buffer>> {
  const source = new GitLabHttpSource({ baseUrl: GITLAB, token: 'sample', allowedProjects: [PROJECT], fetch: seedFetch(samplePages()) });
  const store = new MemoryObjectStore();
  const result = await importLocally(new GitLabAdapter(source), store);
  if (!result.importComplete || result.excluded > 0) {
    throw new Error(`seed export incomplete: excluded=${result.excluded} unreadable=${result.unreadable}`);
  }
  const prefix = s3KeyFor(PROJECT, '');
  const out: Record<string, Buffer> = {};
  for (const [key, body] of store.objects) {
    if (key.startsWith(prefix) && key.endsWith(METADATA_SUFFIX)) out[key.slice(prefix.length)] = body;
  }
  return out;
}

export async function main(argv: readonly string[]): Promise<number> {
  const objects = await generate();
  const onDisk = Object.fromEntries(Object.entries(filesUnder(CORPUS)).filter(([key]) => key.endsWith(METADATA_SUFFIX)));
  if (argv.includes('--check')) {
    if (!sameFiles(onDisk, objects)) {
      console.log('sample-corpus/ metadata files are stale: run pnpm run gen:seed-metadata');
      return 1;
    }
    console.log(`sample-corpus/ metadata files match the importer (${Object.keys(objects).length} metadata files)`);
    return 0;
  }
  for (const rel of Object.keys(onDisk)) {
    if (!(rel in objects)) unlinkSync(join(CORPUS, rel));
  }
  for (const [rel, body] of Object.entries(objects)) writeFileSync(join(CORPUS, rel), body);
  console.log(`wrote ${Object.keys(objects).length} metadata files under sample-corpus/`);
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
