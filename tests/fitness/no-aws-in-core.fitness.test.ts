// Fitness test file: enforces the architecture rule that AWS SDK/CDK imports are restricted
// to adapters/infra, keeping core and modules portable and AWS-free.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// FITNESS (invariant #2, author-owned - do not weaken): core and modules must contain NO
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

// Groups no-AWS checks by protected root so failures identify whether core or modules drifted.
describe('fitness: no AWS in core/modules (#2)', () => {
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
  }
});
