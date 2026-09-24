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
import { main, option, readReview, assertReviewed, type ReviewArtifact } from '../scripts/deploy-production.js';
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
