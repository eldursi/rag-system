// Review L8 (D-105): the dev query console (infra/ui/index.html) must show the index warning that
// every answer and Refusal carries (D-75, D-78). It dropped `index.stale` and `index.partial`, so
// the console hid a stale index. The console is one inline script; this test lifts its
// `indexHtml` function out of the page and runs it without a browser.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PAGE = readFileSync(fileURLToPath(new URL('../infra/ui/index.html', import.meta.url)), 'utf8');

type IndexStatus = { updatedAt: string | null; stale: boolean; partial: boolean } | undefined;

function indexHtml(): (index: IndexStatus) => string {
  const match = /\n {2}function indexHtml\(index\) \{\n[\s\S]*?\n {2}\}\n/.exec(PAGE);
  expect(match, 'infra/ui/index.html defines function indexHtml(index)').not.toBeNull();
  const escapeHtml = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Function('escapeHtml', `${match![0]}\nreturn indexHtml;`)(escapeHtml);
}

describe('the dev console shows the index status (L8)', () => {
  it('shows a stale-index warning', () => {
    expect(indexHtml()({ updatedAt: '2026-11-10T00:00:00Z', stale: true, partial: false })).toMatch(/stale/i);
  });

  it('shows a partial-index warning', () => {
    expect(indexHtml()({ updatedAt: '2026-11-18T00:00:00Z', stale: false, partial: true })).toMatch(/partial/i);
  });

  it('shows no warning for a fresh, complete index', () => {
    const html = indexHtml()({ updatedAt: '2026-11-18T00:00:00Z', stale: false, partial: false });
    expect(html).not.toMatch(/stale|partial/i);
  });

  it('shows nothing when the response has no index', () => {
    expect(indexHtml()(undefined)).toBe('');
  });

  it('every render path calls indexHtml', () => {
    expect(PAGE.match(/indexHtml\(body\.index\)/g)?.length).toBe(2); // answer and Refusal
  });
});
