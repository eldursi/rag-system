// ADR-0012's rule, derived rather than listed: EVERY port has a fake test double.
//
// `tests/fitness/adapters.fitness.test.ts` already carries a test titled "every port has a fake
// test double", and it is author-owned, so this file does not touch it. But that test cannot
// enforce its own title: it imports eight fakes by name and asserts each `toBeInstanceOf` itself,
// which is a list of instances, not a rule. Proven on 2026-09-27 by adding a ninth port with no
// fake - the suite stayed green - and confirmed by counting: nine ports on disk, eight asserted.
// The omitted one was `FreshnessGatePort`, the port behind the 28-hour fail-closed rule.
//
// Nothing was broken by that: `FakeFreshnessGate implements FreshnessGatePort` does exist, and
// `tsc` enforces the `implements` half for every fake that exists. What nothing enforced was a port
// HAVING one, so the hand-maintained list drifted silently when a port was added. This closes that
// by reading both directories, so a tenth port cannot slip through the same way.
//
// Deliberately narrow: it asserts a fake EXISTS for each port. Whether that fake behaves correctly
// is each adapter's own test, and whether it satisfies the interface is the compiler's job.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Port interfaces declared under src/modules/ports. */
function declaredPorts(): string[] {
  const dir = join(REPO, 'src', 'modules', 'ports');
  const names = readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .flatMap((f) => [...readFileSync(join(dir, f), 'utf8').matchAll(/export interface (\w+Port)\b/g)].map((m) => m[1]!));
  // An empty result would make every assertion below vacuously true - the exact failure this file
  // exists to prevent, so it is itself asserted.
  expect(names.length, 'no *Port interfaces found - src/modules/ports changed shape').toBeGreaterThan(0);
  return [...new Set(names)].sort();
}

/** Port interfaces some fake declares it implements. */
function portsWithAFake(): Set<string> {
  const dir = join(REPO, 'src', 'adapters', 'fake');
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

  it('covers the port the hand-maintained list omitted', () => {
    // Named explicitly: this is the one that slipped through, and a regression here would mean the
    // derivation above quietly stopped seeing it.
    expect(declaredPorts()).toContain('FreshnessGatePort');
    expect(portsWithAFake()).toContain('FreshnessGatePort');
  });
});
