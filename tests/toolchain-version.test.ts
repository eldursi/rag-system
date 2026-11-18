// The declared Node version must be the one the Lambdas actually run on.
//
// The project has a definite target, stated three times: seven Lambdas deploy on
// `Runtime.NODEJS_24_X`, and every `node:*` job in `.gitlab-ci.yml` pins the same major. Nothing
// said so to a developer — no `engines`, no `.nvmrc`, no line in any document — so the version you
// happen to have is the version you validate on. Every "green" I reported across this session was
// produced on Node 26, which is not the version CI or Lambda use.
//
// The declarations fix that. This test exists because a STALE declaration is worse than an absent
// one: `engines.node: ">=24"` left behind after the Lambdas move to 26 would actively tell people
// the wrong thing, and npm would keep accepting it silently. So the runtime stays the source of
// truth and the declarations are checked against it, rather than the number being typed in three
// more places.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from './support/live-docs.js';

/** The Node major every Lambda in `infra/` is deployed on. */
function lambdaNodeMajor(): number {
  const found = new Set<number>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts')) {
        for (const [, major] of readFileSync(full, 'utf8').matchAll(/NODEJS_(\d+)_X/g)) {
          found.add(Number(major));
        }
      }
    }
  };
  walk(repoPath('infra'));
  // A mixed set is its own defect: two runtimes means one of them is unintended.
  expect([...found], 'infra declares more than one Node Lambda runtime').toHaveLength(1);
  return [...found][0]!;
}

const LAMBDA_MAJOR = lambdaNodeMajor();

describe('the declared Node version matches what the code deploys on', () => {
  it('package.json engines.node admits the Lambda runtime major and nothing older', () => {
    const pkg = JSON.parse(readFileSync(repoPath('package.json'), 'utf8')) as {
      engines?: { node?: string };
    };
    expect(pkg.engines?.node, 'declare engines.node so npm warns on a mismatch').toBeDefined();
    const floor = Number(/(\d+)/.exec(pkg.engines!.node!)?.[1]);
    expect(floor, `engines.node should floor at ${LAMBDA_MAJOR}, the Lambda runtime`).toBe(LAMBDA_MAJOR);
  });

  it('.nvmrc selects the Lambda runtime major, so tooling picks it by default', () => {
    const nvmrc = readFileSync(repoPath('.nvmrc'), 'utf8').trim();
    expect(Number(nvmrc.replace(/^v/, '').split('.')[0])).toBe(LAMBDA_MAJOR);
  });

  it('every node CI image pins the same major', () => {
    // A runner on a different major than the Lambdas would validate a build nobody ships.
    const ci = readFileSync(repoPath('.gitlab-ci.yml'), 'utf8');
    const majors = [...ci.matchAll(/image:\s*node:(\d+)/g)].map((m) => Number(m[1]));
    expect(majors.length, 'no node image found in .gitlab-ci.yml').toBeGreaterThan(0);
    expect([...new Set(majors)], 'CI node images disagree with the Lambda runtime').toEqual([LAMBDA_MAJOR]);
  });
});
