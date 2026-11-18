// The deploy tooling runs the model residency check (D-56) and prints each model's destination
// regions. These tests spawn the real entry points with a FAKE `aws` first on PATH, so nothing here
// reaches AWS: the fake answers `sts get-caller-identity` and `bedrock get-inference-profile`.
// Own file with a 30 s timeout: spawning tsx is slow under load (see tests/deploy-script-cli.test.ts).
import { describe, it, expect, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

vi.setConfig({ testTimeout: 30_000 });

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = promisify(execFile);
const ACCOUNT = '123456789012';
const APP_PROFILE = `arn:aws:bedrock:eu-west-1:${ACCOUNT}:application-inference-profile/a1b2c3d4e5f6`;

// A fake AWS CLI whose profile resolves to the given destination regions.
function fakeAwsOnPath(regions: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'rag-fake-aws-'));
  const models = regions.map((r) => `{"modelArn":"arn:aws:bedrock:${r}::foundation-model/anthropic.fake"}`).join(',');
  writeFileSync(join(dir, 'aws'), `#!/usr/bin/env bash
case "$1 $2" in
  "sts get-caller-identity") echo '{"Account":"${ACCOUNT}"}' ;;
  "bedrock get-inference-profile") echo '{"type":"APPLICATION","models":[${models}]}' ;;
  *) echo "fake aws: unexpected $*" >&2; exit 99 ;;
esac
`);
  chmodSync(join(dir, 'aws'), 0o755);
  return `${dir}:${process.env.PATH}`;
}

async function spawn(args: string[], PATH: string): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run('pnpm', ['exec', 'tsx', ...args], { cwd: REPO, env: { ...process.env, PATH } });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string };
    return { code: e.code ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

describe('model residency CLI (called by scripts/deploy-dev.sh)', () => {
  it('prints each model with its destination regions when all are allowed', async () => {
    const { code, stdout } = await spawn(['infra/model-residency.ts', `modelArn=${APP_PROFILE}`], fakeAwsOnPath(['eu-west-1', 'eu-central-1']));
    expect(code).toBe(0);
    expect(stdout).toContain(`modelArn: ${APP_PROFILE}`);
    expect(stdout).toContain('destination regions: eu-central-1, eu-west-1');
  });

  it('exits non-zero and names the region when a destination is outside the allowed set', async () => {
    const { code, stderr } = await spawn(['infra/model-residency.ts', `modelArn=${APP_PROFILE}`], fakeAwsOnPath(['eu-west-1', 'us-east-1']));
    expect(code).not.toBe(0);
    expect(stderr).toContain('us-east-1');
  });

  it('is called by deploy-dev.sh through a function, before cdk diff or deploy', () => {
    const script = readFileSync(join(REPO, 'scripts', 'deploy-dev.sh'), 'utf8');
    expect(script).toMatch(/^check_model_residency\(\) \{/m);
    const call = script.search(/^check_model_residency "modelArn=/m);
    expect(call).toBeGreaterThan(0);
    expect(call).toBeLessThan(script.indexOf('pnpm exec cdk deploy'));
    expect(call).toBeLessThan(script.indexOf('pnpm exec cdk diff'));
  });
});

describe('deploy:review runs the residency check before cdk diff', () => {
  it('refuses a model whose destinations leave the allowed set, before any CDK command', async () => {
    const config = JSON.parse(readFileSync(join(REPO, 'deployment', 'production.json'), 'utf8'));
    config.expectedAccountId = ACCOUNT;
    config.context = {
      ...config.context, modelArn: APP_PROFILE, gitlabProjects: ['group/repo'], gitlabBaseUrl: 'https://gitlab.example.com',
      confluenceSpaces: ['ENG'], confluenceBaseUrl: 'https://company.atlassian.net', opsAlertEmail: 'ops@example.com',
    };
    const dir = mkdtempSync(join(tmpdir(), 'rag-review-'));
    writeFileSync(join(dir, 'production.json'), JSON.stringify(config));
    const { code, stderr } = await spawn(
      ['scripts/deploy-production.ts', 'review', '--config', join(dir, 'production.json'), '--review-output', join(dir, 'review.json')],
      fakeAwsOnPath(['eu-west-1', 'us-east-1']),
    );
    expect(code).not.toBe(0);
    expect(stderr).toContain('model residency check refused');
    expect(stderr).toContain('us-east-1');
  });
});
