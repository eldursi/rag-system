// scripts/block-non-dev-deploy.sh: the PreToolUse hook for Bash. Exit 2 blocks the call and puts
// stderr in front of the agent; exit 0 allows it. The hook reads the tool-call JSON on stdin, so
// the test feeds it the same shape Claude Code does. It sees only the typed command, never what an
// npm script expands to: production protection stays in CI and IAM, this is a convenience.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { repoPath } from './support/live-docs.js';

const HOOK = repoPath('scripts/block-non-dev-deploy.sh');

function hook(command: string) {
  // Run it the way .claude/settings.json does: directly, not via bash. A lost executable bit made
  // the hook exit 126 (never blocking) while this test, via bash, stayed green (code review 2026-11-18).
  const r = spawnSync(HOOK, [], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
    encoding: 'utf8',
  });
  return { code: r.status, err: r.stderr };
}

describe('block-non-dev-deploy hook', () => {
  it.each([
    'cdk deploy',
    'pnpm exec cdk deploy',
    'pnpm exec cdk deploy --context env=dev',
    // Legacy npm forms must stay blocked. Built from parts so tests/toolchain-pnpm.test.ts, which
    // greps current files for npm commands, does not read them as advice to run npm.
    ['np' + 'x', 'cdk deploy --all'].join(' '),
    'pnpm run deploy',
    ['npm', 'run deploy -- --context env=dev'].join(' '),
    'pnpm run deploy:production',
    'pnpm exec tsx scripts/deploy-production.ts deploy',
    'cd infra && pnpm exec cdk deploy',
    './scripts/deploy-dev.sh --deploy && pnpm exec cdk deploy',
    'GITLAB_CI=true pnpm run synth',
    'pnpm exec cdk synth --context env=prod',
  ])('blocks %s with exit 2 and a message', (command) => {
    const r = hook(command);
    expect(r.code).toBe(2);
    expect(r.err).toContain('deploy-dev.sh');
  });

  it.each([
    './scripts/deploy-dev.sh --deploy',
    './scripts/deploy-dev.sh',
    'AWS_PROFILE=dev ./scripts/deploy-dev.sh --deploy',
    'pnpm exec cdk synth',
    'pnpm exec cdk diff --context env=dev',
    'pnpm run deploy:validate',
    'pnpm run check',
    'pnpm deploy',
  ])('allows %s', (command) => {
    expect(hook(command).code).toBe(0);
  });

  it('allows a call with no command and ignores bad input', () => {
    const r = spawnSync('bash', [HOOK], { input: '{}', encoding: 'utf8' });
    expect(r.status).toBe(0);
  });

  it('is wired into .claude/settings.json as a Bash PreToolUse hook', () => {
    const s = JSON.parse(readFileSync(repoPath('.claude/settings.json'), 'utf8'));
    const entry = s.hooks.PreToolUse.find((h: { matcher: string }) => h.matcher === 'Bash');
    expect(entry.hooks[0].command).toContain('scripts/block-non-dev-deploy.sh');
  });

  it('denies every non-dev deploy entry point and asks before the dev deploy', () => {
    const p = JSON.parse(readFileSync(repoPath('.claude/settings.json'), 'utf8')).permissions;
    expect(p.ask).toContain('Bash(./scripts/deploy-dev.sh *--deploy*)');
    for (const rule of ['Bash(*cdk deploy*)', 'Bash(*run deploy)', 'Bash(*run deploy *)', 'Bash(*deploy:production*)', 'Bash(*deploy-production.ts deploy*)']) {
      expect(p.deny).toContain(rule);
    }
    expect(p.deny).toContain('Read(./.env*)');
    expect(p.allow).not.toContain('Bash(*)');
  });
});
