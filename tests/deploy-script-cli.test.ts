// The deploy gate's CLI SURFACE, as an operator actually meets it.
//
// `deploy-production.test.ts` covers what the gate refuses, by calling main() and asserting it
// throws. That is the right shape for the logic, but it cannot see what a human reads: main() threw
// straight out of the entry point, so Node printed a source excerpt plus six stack frames around
// the one line saying what to do. Every refusal in this script is a safety property - the CI-only
// gate, the expected-account check, the review-artifact match, the placeholder rejection - and each
// one arrives when someone is mid-deploy and least able to read past noise.
//
// These tests spawn the real script, because the defect only exists at the process boundary.
//
// Own file with an explicit testTimeout: spawning tsx pays Node start-up plus a TypeScript
// transform, and vitest's default 5000 ms has already been observed flaking on exactly this shape
// (see CLAUDE.md - tests/smoke-script.test.ts, tests/live-eval-script.test.ts). Keeping it out of
// deploy-production.test.ts also keeps that file's 12 fast unit tests fast.
import { describe, it, expect, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

vi.setConfig({ testTimeout: 30_000 });

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(REPO, 'scripts', 'deploy-production.ts');
const run = promisify(execFile);

/** Spawn the real CLI and capture how it failed, the way a terminal would show it. */
async function runCli(args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ code: number; stderr: string }> {
  try {
    await run('pnpm', ['exec', 'tsx', SCRIPT, ...args], { cwd: REPO, env: { ...process.env, ...env } });
    return { code: 0, stderr: '' };
  } catch (error) {
    const e = error as { code?: number; stderr?: string };
    return { code: e.code ?? -1, stderr: e.stderr ?? '' };
  }
}

// A stack frame, as Node prints it. Asserting on its ABSENCE is the whole point: the message was
// always there, buried.
const STACK_FRAME = /^\s+at\s/m;

describe('deploy gate CLI: a refusal reads as an instruction, not a crash', () => {
  it('prints the usage line alone when the config flag is missing', async () => {
    const { code, stderr } = await runCli(['validate']);

    expect(code).not.toBe(0); // still a failure - this is about legibility, not leniency
    expect(stderr).toContain('Usage: deploy-production.ts <validate|review|deploy> --config <path>');
    expect(stderr).not.toMatch(STACK_FRAME);
    // The bare message, not a rethrown Error object.
    expect(stderr).not.toContain('Error: Usage:');
  });

  it('prints the CI-only refusal alone, the safety gate most likely to be hit by hand', async () => {
    // GITLAB_CI explicitly emptied rather than inherited, so this asserts the same thing whether it
    // runs on a laptop or inside GitLab CI - where the inherited value would skip the gate entirely.
    const { code, stderr } = await runCli(['deploy', '--config', 'deployment/production.json'], { GITLAB_CI: '' });

    expect(code).not.toBe(0);
    expect(stderr).toContain('production deploy is GitLab CI only');
    expect(stderr).not.toMatch(STACK_FRAME);
  });

  it('still succeeds quietly on the happy path, so the wrapper swallows nothing', async () => {
    // The guard must not turn a working command into a silent one: validate is the command the owner
    // runs first, and it has to keep exiting 0 with its sha256 on stdout.
    const { stdout } = await run('pnpm', ['exec', 'tsx', SCRIPT, 'validate', '--config', 'deployment/production.json'], {
      cwd: REPO,
    });

    expect(stdout).toContain('structurally valid');
    expect(stdout).toMatch(/sha256 [0-9a-f]{64}/);
  });
});
