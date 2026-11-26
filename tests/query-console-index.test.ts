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

// Dead-code removal (owner, 2026-11-26): the console must not show parts the system no longer has,
// and a guardrail block must not be explained as a grounding refusal (D-155).
const CONTRACT = JSON.parse(
  readFileSync(fileURLToPath(new URL('../contracts/query-response.contract.json', import.meta.url)), 'utf8'),
) as { guardrailBlockText: string };

function lift(name: string): string {
  const match = new RegExp(`\\n {2}function ${name}\\([^)]*\\) \\{\\n[\\s\\S]*?\\n {2}\\}\\n`).exec(PAGE);
  expect(match, `infra/ui/index.html defines function ${name}`).not.toBeNull();
  return match![0];
}

function renderRefusal(answer: string): string {
  const constLine = /\n {2}var GUARDRAIL_BLOCK_TEXT = [^\n]*\n/.exec(PAGE)?.[0] ?? '';
  const result = { innerHTML: '' };
  const src = [constLine, lift('escapeHtml'), lift('indexHtml'), lift('diagHtml'), lift('renderAnswer')].join('\n');
  new Function('result', `${src}\nreturn renderAnswer;`)(result)({
    answer, refused: true, citations: [], lane: 'answer', latencyMs: 1, traceId: 't',
  });
  return result.innerHTML;
}

describe('the dev console shows no dead parts', () => {
  it('has no engine badge (engine switch removed, D-127)', () => {
    expect(PAGE).not.toMatch(/id="engine"|class="engine"|\.engine\s*\{|S3 Vectors engine/);
  });

  it('has no Jira source label (no Jira source, D-47)', () => {
    expect(PAGE).not.toMatch(/jira/i);
  });

  it('has no degraded badge or row (degraded is always false)', () => {
    expect(PAGE).not.toMatch(/degraded/i);
  });

  it('has no unused hint id', () => {
    expect(PAGE).not.toMatch(/id="hint"/);
  });

  it('has no stale comments', () => {
    expect(PAGE).not.toMatch(/future addition|slice 6/);
    expect(PAGE).toMatch(/secret-header/); // the header comment says the console needs mode none (ADR-0020)
  });
});

describe('the dev console labels a guardrail block (D-155)', () => {
  it('uses the contract text', () => {
    expect(PAGE).toContain(`var GUARDRAIL_BLOCK_TEXT = ${JSON.stringify(CONTRACT.guardrailBlockText)};`);
  });

  it('does not explain a guardrail block as a grounding refusal', () => {
    const html = renderRefusal(CONTRACT.guardrailBlockText);
    expect(html).toContain('Outside what I can answer');
    expect(html).not.toMatch(/No passage in the corpus grounded/);
  });

  it('still explains an ordinary refusal as a grounding refusal', () => {
    const html = renderRefusal('Not enough information.');
    expect(html).toMatch(/No passage in the corpus grounded/);
    expect(html).not.toContain('Outside what I can answer');
  });
});
