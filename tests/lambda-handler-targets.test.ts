// Every `handler:` string a construct deploys must name a function that exists.
//
// A Lambda's entry point is configured as a STRING - `handler: 'isComplete'`,
// `handler: 'gitlab_export.handler.lambda_handler'` - so nothing type-checks it. Renaming the
// function it names breaks the deployed Lambda while the whole local gate stays green, because the
// tests import those functions directly and never through the string.
//
// The existing fitness tests look like they cover this and do not: they assert the synthesized
// template contains `Handler: 'gitlab_export.handler.lambda_handler'`, which compares the
// construct's literal to the test's own literal. That proves the string is UNCHANGED, not that
// anything with that path exists. Proven on 2026-09-29 by renaming `lambda_handler` in
// `ingestion/gitlab_export/handler.py`: all 189 ingestion tests stayed green, and no Python test
// mentions `lambda_handler` at all.
//
// Roots and handler strings are both read off disk, so a new Lambda is covered by existing here
// rather than by being added to a list.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONSTRUCTS = join(REPO, 'infra', 'constructs');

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
    expect(handlerStrings().length, 'no `handler:` strings found - the constructs changed shape').toBeGreaterThan(5);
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

  it('covers the cross-language half, where the gap was proven', () => {
    // The Python handlers are the ones with no coverage at all - named explicitly so a regression
    // in the derivation above cannot quietly stop seeing them.
    const python = handlerStrings().filter((h) => h.endsWith('.lambda_handler'));
    expect(python.length).toBeGreaterThanOrEqual(3);
  });
});
