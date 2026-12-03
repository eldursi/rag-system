/**
 * The dev seed metadata files (`sample-corpus/**\/*.md.metadata.json`) are what the real importer writes.
 *
 * `scripts/gen-seed-metadata.ts` runs each sample page through `GitLabHttpSource` (fed GitLab-shaped JSON
 * replies instead of HTTP), the GitLab adapter and the engine. There is no second copy of the metadata rules
 * to drift. These tests fail when a committed metadata file differs from that output.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate } from '../../scripts/gen-seed-metadata.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CORPUS = join(ROOT, 'sample-corpus');
const METADATA_SUFFIX = '.metadata.json';

/** Every file under `dir`, keyed by its POSIX path below `dir`. */
function filesUnder(dir: string): Record<string, Buffer> {
  const out: Record<string, Buffer> = {};
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else out[relative(dir, path).split(sep).join('/')] = readFileSync(path);
    }
  };
  walk(dir);
  return out;
}

function onDisk(): Record<string, Buffer> {
  return Object.fromEntries(Object.entries(filesUnder(CORPUS)).filter(([key]) => key.endsWith(METADATA_SUFFIX)));
}

const attributesOf = (raw: Buffer): Record<string, unknown> => JSON.parse(raw.toString('utf8')).metadataAttributes;

describe('SeedMetadataTest', () => {
  it('the committed metadata files equal the importer output', async () => {
    expect(onDisk()).toEqual(await generate());
  });

  it('every sample page has a metadata file with a date', () => {
    // The seed demonstrates freshness: each page declares a front-matter date, so the real
    // builder writes `modified_at` (it never invents one).
    const pages = Object.keys(filesUnder(CORPUS)).filter((key) => key.endsWith('.md'));
    expect(Object.keys(onDisk()).map((key) => key.slice(0, -METADATA_SUFFIX.length)).sort()).toEqual(pages.sort());
    for (const raw of Object.values(onDisk())) {
      expect(attributesOf(raw)).toHaveProperty('modified_at');
    }
  });

  it('only the legacy runbook is deprecated', () => {
    const flagged = Object.entries(onDisk())
      .filter(([, raw]) => (attributesOf(raw).deprecated as { value: { booleanValue: boolean } }).value.booleanValue)
      .map(([key]) => key);
    expect(flagged).toEqual(['runbooks/incident-response-legacy.md.metadata.json']);
  });
});
