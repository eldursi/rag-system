// The production deploy gate.
//
// This script performs the only deploy that touches production, and NONE of its refusals had a
// test - not because they were judged low risk, but because `main(process.argv.slice(2))` ran at
// import time, so importing the module to exercise a refusal would instead execute a deploy
// command. It was untestable by construction. The entry point is now guarded, which is what makes
// the tests below possible at all.
//
// Everything here tests a REFUSAL. A deploy gate is only worth what it declines.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { main, option, readReview, assertReviewed, costTagVerdict, type ReviewArtifact } from '../scripts/deploy-production.js';
import { readDeploymentConfig } from '../infra/deployment-config.js';

const CONFIG = 'deployment/production.json';
const { config, sha256 } = readDeploymentConfig(CONFIG);
const HEAD = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

function tmpFile(name: string, body: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'rag-deploy-')), name);
  writeFileSync(path, body);
  return path;
}

const validArtifact: ReviewArtifact = {
  version: 1,
  revision: HEAD,
  configSha256: sha256,
  accountId: config.expectedAccountId,
  targetStacks: config.targetStacks,
};

describe('deploy gate: a production deploy cannot be started outside CI', () => {
  it('refuses before touching config or AWS', () => {
    const previous = process.env.GITLAB_CI;
    delete process.env.GITLAB_CI;
    try {
      // No --config at all: if this reached config handling it would report a usage error instead,
      // which is how we know the CI gate is checked first and needs nothing external.
      expect(() => main(['deploy'])).toThrow(/GitLab CI only/);
    } finally {
      if (previous === undefined) delete process.env.GITLAB_CI; else process.env.GITLAB_CI = previous;
    }
  });
});

describe('deploy gate: the review artifact must match what is being deployed', () => {
  it('accepts an artifact for this revision, config and target', () => {
    expect(() => assertReviewed(validArtifact, sha256, config)).not.toThrow();
  });

  it('refuses an artifact from a different revision', () => {
    const stale = { ...validArtifact, revision: 'a'.repeat(40) };
    expect(() => assertReviewed(stale, sha256, config)).toThrow(/different git revision/);
  });

  it('refuses an artifact reviewed against different configuration', () => {
    // The scenario: someone reviews a diff, then edits the config before the deploy job runs.
    expect(() => assertReviewed(validArtifact, 'b'.repeat(64), config)).toThrow(/different deployment configuration/);
  });

  it('refuses an artifact for a different account', () => {
    const wrongAccount = { ...validArtifact, accountId: '999999999999' };
    expect(() => assertReviewed(wrongAccount, sha256, config)).toThrow(/does not match deployment configuration/);
  });

  it('refuses an artifact for different target stacks', () => {
    const wrongStacks = { ...validArtifact, targetStacks: [...config.targetStacks].reverse() };
    expect(() => assertReviewed(wrongStacks, sha256, config)).toThrow(/does not match deployment configuration/);
  });
});

describe('deploy gate: a malformed review artifact is rejected, not coerced', () => {
  it('refuses a file that is not JSON', () => {
    expect(() => readReview(tmpFile('r.json', 'not json'))).toThrow(/not a valid review artifact/);
  });

  it('refuses JSON that is not an object', () => {
    expect(() => readReview(tmpFile('r.json', '"a string"'))).toThrow(/not a review artifact/);
  });

  it('refuses an unknown artifact version', () => {
    const body = JSON.stringify({ ...validArtifact, version: 2 });
    expect(() => readReview(tmpFile('r.json', body))).toThrow(/unsupported review artifact shape/);
  });

  it('refuses an artifact missing a field, rather than defaulting it', () => {
    const { accountId: _dropped, ...withoutAccount } = validArtifact;
    expect(() => readReview(tmpFile('r.json', JSON.stringify(withoutAccount)))).toThrow(/unsupported review artifact shape/);
  });

  it('round-trips a valid artifact', () => {
    expect(readReview(tmpFile('r.json', JSON.stringify(validArtifact)))).toEqual(validArtifact);
  });
});

describe('deploy gate: option parsing', () => {
  it('reads a value', () => {
    expect(option(['deploy', '--config', 'x.json'], '--config')).toBe('x.json');
  });

  it('returns undefined for an absent flag', () => {
    expect(option(['deploy'], '--config')).toBeUndefined();
  });

  it('refuses a flag with no value rather than silently taking the next flag as one', () => {
    expect(() => option(['deploy', '--config', '--review-input', 'r.json'], '--config'))
      .toThrow(/--config requires a value/);
    expect(() => option(['deploy', '--config'], '--config')).toThrow(/--config requires a value/);
  });
});

// The placeholder gate is one line - `assertDeployableProductionConfig(config)` - and it sits ABOVE
// the review/deploy branch, so that single call guards both paths. Which is also why deleting it
// opens both at once, and why nothing noticing would be bad: every existing test here either calls
// that function directly, or drives `main(['deploy'])` and is satisfied by the GitLab-CI refusal
// that throws earlier. So the call site itself was unguarded - the same hollow shape found twice
// this week in the grounding-threshold and retrieval-breadth guards.
//
// Drives the real entry point against the real checked-in template, which still carries
// `replace-me` values. It cannot reach AWS: validation throws before `assertIdentity`.
describe('deploy gate: the placeholder check is wired, not merely exported', () => {
  for (const command of ['review', 'deploy'] as const) {
    it(`refuses the checked-in template through main(['${command}'])`, () => {
      const previous = process.env.GITLAB_CI;
      process.env.GITLAB_CI = 'true'; // clear the CI gate so the placeholder check is what refuses
      try {
        const out = join(mkdtempSync(join(tmpdir(), 'deploy-gate-')), 'review.json');
        const args = command === 'review'
          ? ['review', '--config', CONFIG, '--review-output', out]
          : ['deploy', '--config', CONFIG, '--review-input', out];
        expect(() => main(args)).toThrow(/destination facts|placeholder/);
      } finally {
        if (previous === undefined) delete process.env.GITLAB_CI; else process.env.GITLAB_CI = previous;
      }
    });
  }
});

// Ticket 63, D-146: `deploy:review` checks the `project` cost-allocation tag with the D-145 rule that
// `deploy-dev.sh --preflight` uses. Without the tag both budgets match no spend, so the monthly stop
// (the budget that sets the kill switch) cannot fire.
describe('deploy gate: review refuses while the project cost tag is inactive (D-146)', () => {
  it('passes when the tag is Active', () => {
    expect(costTagVerdict('Active', true).level).toBe('pass');
  });

  it('refuses when our stacks exist and the tag is Inactive', () => {
    const verdict = costTagVerdict('Inactive', true);
    expect(verdict.level).toBe('fail');
    expect(verdict.message).toMatch(/not Active.*monthly stop cannot fire.*DEPLOYER\.md step 10/);
  });

  it('refuses when our stacks exist and the tag is not listed at all', () => {
    expect(costTagVerdict('', true).level).toBe('fail');
  });

  it('only warns on a first deploy: AWS lists the tag after tagged resources exist', () => {
    const verdict = costTagVerdict('Inactive', false);
    expect(verdict.level).toBe('warn');
    expect(verdict.message).toMatch(/first deploy/);
  });

  it('only warns when the status cannot be read: a failed read proves nothing', () => {
    expect(costTagVerdict(undefined, true).level).toBe('warn');
    expect(costTagVerdict(undefined, false).level).toBe('warn');
  });

  // The check needs AWS, so no test can drive main(['review']) to it. Pin the call site instead:
  // an exported check that review never calls is the hollow shape described above.
  it('is called in the review branch, before cdk diff', () => {
    const source = readFileSync('scripts/deploy-production.ts', 'utf8');
    const review = source.slice(source.indexOf("if (command === 'review')"));
    const check = review.indexOf('assertCostTag(config)');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(review.indexOf("runCdk('diff', config)"));
  });
});
