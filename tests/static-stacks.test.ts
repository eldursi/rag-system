// Ticket 20 / D-51: the optional static stacks (RagDocsStack, RagWebStack) are added only by an
// explicit context flag, never by the presence of a build folder. A stray `site/` or `dist/` must
// not change what `cdk synth` produces.
import { describe, it, expect, afterEach } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from '../infra/app.js';
import { APP_DIST_PATH, DOCS_SITE_PATH } from '../infra/web-stack.js';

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

describe('optional static stacks need an explicit context flag (D-51)', () => {
  it('synth is identical whether or not the build folders exist', () => {
    const without = names();
    fakeBuild(DOCS_SITE_PATH);
    fakeBuild(APP_DIST_PATH);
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

  it('webStack=true adds RagWebStack only', () => {
    fakeBuild(APP_DIST_PATH);
    const n = names({ webStack: 'true' });
    expect(n).toContain('RagWebStack');
    expect(n).not.toContain('RagDocsStack');
  });

  it('a flag with no build folder fails with a clear message, not a silent skip', () => {
    if (existsSync(DOCS_SITE_PATH)) return; // a real build exists here; nothing to prove
    expect(() => names({ docsStack: 'true' })).toThrow(/docsStack.*site/);
  });
});
