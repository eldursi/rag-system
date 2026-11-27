// Fitness (ADR-0012): every port in src/modules/ports has a fake under src/adapters/fake, derived by
// reading both folders. tsc checks that each fake satisfies its port; each adapter's own test checks
// behaviour. The 2-adapter seam of AnswerGenerationPort: src/adapters/bedrock/answer-generation-seam.test.ts.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from '../support/repo.js';

/** Port interfaces declared under src/modules/ports. */
function declaredPorts(): string[] {
  const dir = repoPath(join('src', 'modules', 'ports'));
  const names = readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .flatMap((f) => [...readFileSync(join(dir, f), 'utf8').matchAll(/export interface (\w+Port)\b/g)].map((m) => m[1]!));
  expect(names.length, 'no *Port interfaces found - src/modules/ports changed shape').toBeGreaterThan(0);
  return [...new Set(names)].sort();
}

/** Port interfaces some fake declares it implements. */
function portsWithAFake(): Set<string> {
  const dir = repoPath(join('src', 'adapters', 'fake'));
  const implemented = readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .flatMap((f) => [...readFileSync(join(dir, f), 'utf8').matchAll(/implements (\w+Port)\b/g)].map((m) => m[1]!));
  expect(implemented.length, 'no fake declares `implements …Port` - src/adapters/fake changed shape').toBeGreaterThan(0);
  return new Set(implemented);
}

describe('ADR-0012: every port has a fake, as a rule rather than a list', () => {
  it('finds a fake implementing every declared port', () => {
    const withFake = portsWithAFake();
    const missing = declaredPorts().filter((p) => !withFake.has(p));

    expect(
      missing,
      'A port with no fake cannot be exercised without AWS, which is what keeps src/core and ' +
        'src/modules testable (ADR-0012/ADR-0013). Add a fake under src/adapters/fake that ' +
        'declares `implements <Port>`.',
    ).toEqual([]);
  });
});
