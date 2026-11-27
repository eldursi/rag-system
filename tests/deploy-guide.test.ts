// Lint for the laptop deploy guide (ticket 00e, D-72; moved to docs/deploy-dev-from-a-laptop.md by D-117).
//
// A deployer agent follows docs/deploy-dev-from-a-laptop.md top to bottom with no other context.
// These checks keep the guide runnable: every step can be verified, the commands match the scripts,
// no live account id or URL leaks into current docs, and the one expected smoke result is the one the
// smoke script really prints for a deploy with no sources.
import { describe, it, expect, vi } from 'vitest';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

vi.setConfig({ testTimeout: 30_000 });

const root = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const read = (path: string) => readFileSync(root(path), 'utf8');
const GUIDE = read('docs/deploy-dev-from-a-laptop.md');
const DEPLOY_SCRIPT = read('scripts/deploy-dev.sh');

describe('deploy guide: steps are checkable', () => {
  const steps = GUIDE.split(/^### Step /m).slice(1);

  it('has steps', () => {
    expect(steps.length).toBeGreaterThanOrEqual(10);
  });

  it('gives every step a "Worked when" line', () => {
    const missing = steps.filter((s) => !s.includes('**Worked when:**')).map((s) => s.split('\n')[0]);
    expect(missing).toEqual([]);
  });

  it('marks the human-only steps', () => {
    const humanSteps = steps.filter((s) => s.split('\n')[0]!.includes('HUMAN ONLY'));
    // Use case and model access, alert email confirmation, cost tag, security-change approval.
    expect(humanSteps.length).toBeGreaterThanOrEqual(3);
    expect(GUIDE).toMatch(/approve the security prompt/i);
  });

  it('marks every deployer-side answer still missing', () => {
    expect(GUIDE).toContain('DEPLOYER-FILL');
  });
});

describe('deploy guide: commands match the scripts', () => {
  it('names the preflight and deploy flags the script implements', () => {
    for (const flag of ['--preflight', '--deploy']) {
      expect(GUIDE).toContain(`deploy-dev.sh ${flag}`);
      expect(DEPLOY_SCRIPT).toContain(flag);
    }
  });

  it('names every input the preflight reads, as the script spells it', () => {
    for (const name of ['expectedAccountId', 'opsAlertEmail', 'EXPECTED_ACCOUNT_ID', 'OPS_ALERT_EMAIL', 'MODEL_PROFILE_ID', 'MODEL_ARN', 'PREFLIGHT_SKIP_MODEL_PROBE']) {
      expect(GUIDE, name).toContain(name);
      expect(DEPLOY_SCRIPT, name).toContain(name);
    }
  });

  it('names the doctor and the stacks', () => {
    expect(GUIDE).toContain('./scripts/doctor.sh');
    expect(GUIDE).toContain('RagIngestionStack');
    expect(GUIDE).toContain('RagRetrievalStack');
  });

  it('lists the deployer-editable settings and says nothing else is edited', () => {
    expect(GUIDE).toMatch(/deployer-editable/i);
    for (const name of ['dailyCap', 'MODEL_PROFILE_ID', 'expectedAccountId', 'opsAlertEmail']) expect(GUIDE).toContain(name);
    expect(GUIDE).toMatch(/nothing else/i);
  });

  it('uses one model name', () => {
    expect(GUIDE).toContain('Claude Haiku 4.5');
    expect(GUIDE).not.toMatch(/sonnet/i);
  });
});

describe('current docs carry no live account id or endpoint', () => {
  const files = ['README.md', 'docs/deploy-dev-from-a-laptop.md', 'docs/13_connecting_data_sources.md'];
  for (const file of files) {
    it(`${file} has no dev account id, live URL or old console path`, () => {
      const text = read(file);
      expect(text).not.toContain('284455008985');
      expect(text).not.toMatch(/zciuki7m21|dmrk48kaxes01|d2d74m9yuabw9c/);
      expect(text).not.toContain('Model access → Manage');
    });
  }
});

describe('deploy guide: the expected smoke result is the real one', () => {
  // A deploy with no sources: the query Lambda fails at cold start (compose.ts, tested in
  // src/compose.test.ts), so API Gateway answers 502 on every POST. The smoke script no longer
  // probes GET / (the console is dev-only, ticket 20).
  it('matches what scripts/smoke.mjs prints against that API', async () => {
    const server = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        const post = req.method === 'POST';
        res.writeHead(post ? 502 : 200, { 'content-type': 'application/json' });
        res.end(post ? '{"message":"Internal server error"}' : '{}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    const out = await new Promise<string>((resolve) => {
      execFile(process.execPath, [root('scripts/smoke.mjs')], {
        env: { ...process.env, RAG_BASE_URL: `http://127.0.0.1:${port}/` }, timeout: 60_000,
      }, (_error, stdout, stderr) => resolve(`${stdout}${stderr}`));
    });
    await new Promise<void>((resolve) => server.close(() => resolve()));

    const significant = (text: string) => text.split('\n').filter((l) => /^(PASS|FAIL|SKIP|Guarded|Checks skipped|SMOKE)/.test(l)).join('\n');
    const marker = GUIDE.indexOf('EXPECTED-SMOKE-RESULT');
    expect(marker, 'the guide needs an EXPECTED-SMOKE-RESULT marker before the output block').toBeGreaterThan(-1);
    const block = GUIDE.slice(marker).match(/```text\n([\s\S]*?)```/);
    expect(block, 'a ```text block must follow the marker').not.toBeNull();
    expect(significant(block![1]!)).toBe(significant(out));
  });
});
