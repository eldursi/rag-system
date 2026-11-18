// Every `handler:` string a construct deploys must name a function that exists.
//
// A Lambda's entry point is configured as a STRING - `handler: 'isComplete'`,
// `handler: 'gitlab_export.handler.lambda_handler'` - so nothing type-checks it. Rename the
// function it names and the deployed Lambda cannot start, while the local gate stays green: the
// tests import those functions directly and never through the string.
//
// The existing fitness tests look like coverage and are not: they assert the template contains
// `Handler: 'gitlab_export.handler.lambda_handler'`, comparing the construct's literal to their own
// copy of it. That proves the string is UNCHANGED, not that anything with that path exists.
// Renaming the real Python function leaves all 189 ingestion tests green.
//
// Roots and handler strings are both read off disk, so a new Lambda is covered by existing here
// rather than by being added to a list.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from './support/live-docs.js';

const CONSTRUCTS = repoPath(join('infra', 'constructs'));

const constructFiles = (): string[] =>
  readdirSync(CONSTRUCTS).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));

/**
 * Asset roots any construct declares, as `const X = join(dirname(fileURLToPath(import.meta.url)),
 * …segments)`. Collected across every construct because a handler string and the root it resolves
 * against need not sit in the same file - the Python ones do not.
 */
function declaredRoots(): string[] {
  const roots = constructFiles().flatMap((f) => {
    const src = readFileSync(join(CONSTRUCTS, f), 'utf8');
    return [...src.matchAll(/const \w+ = join\(dirname\(fileURLToPath\(import\.meta\.url\)\),([^)]*)\)/g)].map((m) =>
      join(CONSTRUCTS, ...[...m[1]!.matchAll(/'([^']+)'/g)].map((s) => s[1]!)),
    );
  });
  return [...new Set(roots)];
}

/** Every `handler: '…'` string the constructs deploy. */
function handlerStrings(): string[] {
  const found = constructFiles().flatMap((f) =>
    [...readFileSync(join(CONSTRUCTS, f), 'utf8').matchAll(/handler: '([^']+)'/g)].map((m) => m[1]!),
  );
  return [...new Set(found)];
}

/** Does `handler` name something that exists under `root`? */
function resolvesUnder(root: string, handler: string): boolean {
  const parts = handler.split('.');
  const fn = parts[parts.length - 1]!;
  if (/\.(ts|mjs|js)$/.test(root)) {
    // The root IS the entry file; the handler must be a bare exported identifier.
    return parts.length === 1 && exportsName(root, fn);
  }
  // The root is an asset directory: the leading segments are a file path within it.
  const stem = join(root, ...parts.slice(0, -1));
  return ['.py', '.mjs', '.js', '.ts'].some((ext) => existsSync(stem + ext) && exportsName(stem + ext, fn));
}

function exportsName(file: string, name: string): boolean {
  const src = readFileSync(file, 'utf8');
  return file.endsWith('.py')
    ? new RegExp(`^(async )?def ${name}\\b`, 'm').test(src)
    : new RegExp(`export (const|function|async function) ${name}\\b`, 'm').test(src);
}

describe('every deployed Lambda handler string names a function that exists', () => {
  it('finds handlers and roots to check, so this cannot pass by matching nothing', () => {
    // 4 distinct strings today: 'handler', 'handler.handler' and the 2 Python exporters. The floor was
    // 6 until D-109 deleted the managed-KB custom resource and its 4 handler names.
    expect(handlerStrings().length, 'no `handler:` strings found - the constructs changed shape').toBeGreaterThanOrEqual(4);
    expect(declaredRoots().length, 'no asset roots found - the constructs changed shape').toBeGreaterThan(2);
  });

  it('resolves each one against a declared asset root', () => {
    const roots = declaredRoots();
    const unresolved = handlerStrings().filter((h) => !roots.some((r) => resolvesUnder(r, h)));

    expect(
      unresolved,
      'A handler string naming nothing deploys a Lambda that cannot start, and no other test in ' +
        'this repository would catch it: the fitness tests compare the template string to their ' +
        'own copy of it, and the unit tests import the function directly rather than by name.',
    ).toEqual([]);
  });
});
