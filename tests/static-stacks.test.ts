// Ticket 20 / D-51: the optional docs stack (RagDocsStack) is added only by an explicit context flag,
// never by the presence of a build folder. A stray `site/` or standalone `dist/` must not change what
// `cdk synth` produces. The CloudFront chat app (RagWebStack) is removed: no synth contains it.
import { describe, it, expect, afterEach } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../infra/app.js';
import { DOCS_SITE_PATH } from '../infra/web-stack.js';

// The standalone Vite app's build folder: a local dev harness only, never a stack input.
const STANDALONE_DIST = fileURLToPath(new URL('../frontend/apps/standalone/dist', import.meta.url));

const names = (context?: Record<string, unknown>) =>
  buildApp(context)
    .node.children.filter((c): c is Stack => Stack.isStack(c))
    .map((s) => s.stackName)
    .sort();

const created: string[] = [];
function fakeBuild(dir: string) {
  if (existsSync(dir)) return; // never touch a real build folder
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<html></html>');
  created.push(dir);
}
afterEach(() => {
  while (created.length) rmSync(created.pop()!, { recursive: true, force: true });
});

describe('the optional docs stack needs an explicit context flag (D-51)', () => {
  it('synth is identical whether or not the build folders exist', () => {
    const without = names();
    fakeBuild(DOCS_SITE_PATH);
    fakeBuild(STANDALONE_DIST);
    expect(names()).toEqual(without);
    expect(without).not.toContain('RagDocsStack');
    expect(without).not.toContain('RagWebStack');
  });

  it('docsStack=true adds RagDocsStack only', () => {
    fakeBuild(DOCS_SITE_PATH);
    const n = names({ docsStack: 'true' });
    expect(n).toContain('RagDocsStack');
    expect(n).not.toContain('RagWebStack');
  });

  it('no synth contains a CloudFront chat stack, even with the old webStack flag (ticket 20)', () => {
    fakeBuild(DOCS_SITE_PATH);
    fakeBuild(STANDALONE_DIST);
    for (const context of [undefined, { webStack: 'true' }, { docsStack: 'true', webStack: 'true' }]) {
      expect(names(context)).not.toContain('RagWebStack');
    }
    expect(names({ webStack: 'true' })).toEqual(['RagIngestionStack', 'RagRetrievalStack']);
  });

  it('a flag with no build folder fails with a clear message, not a silent skip', () => {
    if (existsSync(DOCS_SITE_PATH)) return; // a real build exists here; nothing to prove
    expect(() => names({ docsStack: 'true' })).toThrow(/docsStack.*site/);
  });
});

// Ticket 25 (D-109): the legacy RagStack is deleted. The app builds the 2 target stacks, plus
// RagDocsStack with `--context docsStack=true`. The old `legacyStack` flag adds nothing.
describe('only the target stacks synthesize (D-109)', () => {
  it('a plain synth has only the 2 target stacks', () => {
    expect(names()).toEqual(['RagIngestionStack', 'RagRetrievalStack']);
  });

  it('docsStack=true adds exactly RagDocsStack', () => {
    fakeBuild(DOCS_SITE_PATH);
    expect(names({ docsStack: 'true' })).toEqual(['RagDocsStack', 'RagIngestionStack', 'RagRetrievalStack']);
  });

  it('the removed legacyStack flag no longer adds RagStack', () => {
    expect(names({ legacyStack: 'true' })).toEqual(['RagIngestionStack', 'RagRetrievalStack']);
  });

  it('infra/app.ts no longer exports RagStack', async () => {
    expect(Object.keys(await import('../infra/app.js'))).not.toContain('RagStack');
  });
});
