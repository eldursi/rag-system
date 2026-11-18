// Fitness test file: enforces the architecture rule that AWS SDK/CDK imports are restricted
// to adapters/infra, keeping core and modules portable and AWS-free.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// FITNESS (AGENTS.md rule 3, author-owned - do not weaken): core and modules must contain NO
// AWS SDK / CDK imports. AWS specifics belong only in src/adapters. This file-scan is the
// authoritative guard (the ESLint rule is the fast-feedback mirror).
const ROOTS = ['src/core', 'src/modules'];
const FORBIDDEN: ReadonlyArray<RegExp> = [
  /from\s+['"]@aws-sdk\//,
  /from\s+['"]aws-cdk-lib/,
  /from\s+['"]@aws-cdk\//,
  /from\s+['"]aws-cdk['"]/,
  /require\(\s*['"]@?aws-/,
];

// Recursively lists TypeScript files under a root so the no-AWS rule applies to nested modules
// without relying on developers to keep a file list current.
function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsFiles(path));
    else if (entry.name.endsWith('.ts')) out.push(path);
  }
  return out;
}

// The hexagon's dependency DIRECTION, which the AWS scan above does not cover. `src/adapters` may
// import `src/core` and `src/modules`; the reverse inverts the seam. This is not a subset of the
// no-AWS rule: a module can import an adapter that itself imports no AWS type at all and still
// make the domain unusable without the adapter package. That is exactly what happened -
// `src/modules/serving/handler.ts` imported `../../adapters/request-deadline.js` for an
// `AsyncLocalStorage` helper, and neither the ESLint rule nor the scan above could see it,
// because both only look for `@aws-sdk/*`.
//
// Tests are exempt: a module test importing a fake from `src/adapters/fake` is the intended way
// to exercise the domain without AWS.
//
// Known limit, stated rather than left to be discovered: this matches static `from '...'` clauses
// only. A dynamic `await import('../../adapters/x.js')` would slip through. That is accepted - the
// rule is a tripwire for the accident this repo actually had, not a sandbox. Mutation-checked
// 2026-09-24 against three violations (the original `handler.ts` import, a type-only import in
// `core`, and a fake imported from `modules` production code); all three go red.
const ADAPTER_IMPORT = /from\s+['"][^'"]*\/adapters\/[^'"]*['"]/;

// Groups no-AWS checks by protected root so failures identify whether core or modules drifted.
describe('fitness: no AWS in core/modules (AGENTS.md rule 3)', () => {
  for (const root of ROOTS) {
    // Verifies one protected root at a time, because a precise failing path makes architecture
    // violations easier to fix without weakening the rule.
    it(`${root} imports no AWS SDK/CDK`, () => {
      for (const file of tsFiles(root)) {
        const src = readFileSync(file, 'utf8');
        for (const re of FORBIDDEN) {
          expect(re.test(src), `${file} must not match ${re}`).toBe(false);
        }
      }
    });

    // Same roots, second rule: nothing in core/modules may reach DOWN into the adapter layer.
    it(`${root} imports nothing from src/adapters (production code)`, () => {
      for (const file of tsFiles(root)) {
        if (file.endsWith('.test.ts')) continue;
        const src = readFileSync(file, 'utf8');
        expect(
          ADAPTER_IMPORT.test(src),
          `${file} must not import from src/adapters - the domain may not depend on the adapter layer`,
        ).toBe(false);
      }
    });
  }
});
