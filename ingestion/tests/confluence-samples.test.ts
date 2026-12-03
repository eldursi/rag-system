/**
 * The dev Confluence samples (`sample-confluence/`) are what the real importer writes.
 *
 * `scripts/gen-confluence-samples.ts` runs each hand-written page through `ConfluenceHttpSource.readPage`, the
 * adapter and the engine. These tests fail when `sample-confluence/corpus/` drifts from that output, or when a
 * page loses the Confluence feature it exists to test.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate } from '../../scripts/gen-confluence-samples.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CORPUS = join(ROOT, 'sample-confluence', 'corpus');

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

const MARKERS: Record<string, string[]> = {
  'ENG/98001.html': ['rowspan="2"', 'class="confluenceTh"', 'data-macro-name="toc"', 'data-macro-name="status"'],
  'ENG/98002.html': ['class="syntaxhighlighter-pre"', '&gt; 0.005', '&amp;&amp;', 'class="expand-container'],
  'ENG/98003.html': ['class="confluence-embedded-image', 'confluence-information-macro-information',
    'confluence-information-macro-note'],
  'ENG/98004.html': ['data-macro-name="details"', 'Getting issue details...', 'data-macro-name="excerpt"'],
  'ENG/98005.html': ['user-mention', 'class="inline-task-list"', '<time datetime=', 'data-macro-name="excerpt-include"'],
  'ENG/98006.html': ['confluence-information-macro-warning'],
  'OPS/99001.html': ['colspan="2"', '<br/>', '<ul><li>'],
  'OPS/99002.html': ['brush: sql', '&lt; 16 * 1024 * 1024', 'Zoë Müller', '“'],
  'OPS/99003.html': ["We've encountered an issue exporting this macro", '<table class="aui"<thead>', 'mailto:'],
  'OPS/99004.html': ['data-macro-name="children"', 'R34'],
};

describe('ConfluenceSamplesTest', () => {
  it('the checked in corpus equals the importer output', async () => {
    expect(filesUnder(CORPUS)).toEqual(await generate());
  });

  it('each page keeps the confluence feature it tests', () => {
    for (const [key, wanted] of Object.entries(MARKERS)) {
      const body = readFileSync(join(CORPUS, key), 'utf8');
      for (const marker of wanted) {
        expect(body, `${key} lost ${JSON.stringify(marker)}`).toContain(marker);
      }
    }
  });

  it('only the deprecated page carries the deprecated flag', () => {
    const flagged = Object.entries(filesUnder(CORPUS))
      .filter(([key]) => key.endsWith('.metadata.json'))
      .filter(([, raw]) => {
        const attributes = JSON.parse(raw.toString('utf8')).metadataAttributes;
        return (attributes.deprecated as { value: { booleanValue: boolean } }).value.booleanValue;
      })
      .map(([key]) => key.split('/').pop());
    expect(flagged).toEqual(['98006.html.metadata.json']);
  });
});
