// The repository uses pnpm, pinned, and every toolchain pin agrees with CI (ticket 00c, D-46).
//
// Each check encodes one line of the ticket's Done-when list, so a later change that drifts back
// to npm, or lets a pin and CI disagree, fails here with the fix in the message.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { repoPath } from './support/live-docs.js';

const read = (path: string) => readFileSync(repoPath(path), 'utf8');
const PNPM_PIN = /^pnpm@12\.\d+\.\d+$/;

describe('pnpm replaces npm', () => {
  it.each(['package-lock.json', 'frontend/package-lock.json', 'frontend/packages/backstage-plugin-rag/package-lock.json'])(
    '%s is gone',
    (file) => {
      expect(existsSync(repoPath(file)), `${file} must be deleted; the lock file is pnpm-lock.yaml`).toBe(false);
    },
  );

  it.each(['pnpm-lock.yaml', 'frontend/pnpm-lock.yaml', 'frontend/packages/backstage-plugin-rag/pnpm-lock.yaml'])(
    '%s exists',
    (file) => {
      expect(existsSync(repoPath(file)), `${file} is missing; run pnpm install`).toBe(true);
    },
  );

  it.each(['package.json', 'frontend/package.json'])('%s pins an exact pnpm version in packageManager', (file) => {
    const pkg = JSON.parse(read(file)) as { packageManager?: string };
    expect(pkg.packageManager, `${file} needs "packageManager": "pnpm@<exact version>"`).toMatch(PNPM_PIN);
  });

  it('the root and frontend pin the same pnpm version', () => {
    const root = JSON.parse(read('package.json')) as { packageManager?: string };
    const frontend = JSON.parse(read('frontend/package.json')) as { packageManager?: string };
    expect(frontend.packageManager).toBe(root.packageManager);
  });

  it('the frontend workspace is declared in pnpm-workspace.yaml, not in package.json', () => {
    const pkg = JSON.parse(read('frontend/package.json')) as { workspaces?: unknown };
    expect(pkg.workspaces, 'move "workspaces" into frontend/pnpm-workspace.yaml').toBeUndefined();
    const yaml = read('frontend/pnpm-workspace.yaml');
    for (const glob of ['packages/rag-chat-core', 'packages/rag-chat-ui', 'apps/*']) {
      expect(yaml).toContain(glob);
    }
  });

  it.each(['pnpm-workspace.yaml', 'frontend/pnpm-workspace.yaml'])(
    '%s rules on the esbuild build script (strictDepBuilds fails the install otherwise)',
    (file) => {
      const yaml = read(file);
      expect(yaml).toMatch(/allowBuilds:/);
      expect(yaml).toMatch(/esbuild:\s*(true|false)/);
    },
  );

  it('cdk.json runs the app with pnpm exec tsx', () => {
    const app = (JSON.parse(read('cdk.json')) as { app: string }).app;
    expect(app).toBe('pnpm exec tsx infra/app.ts');
  });

  it('CI installs with a frozen lock file and never calls npm', () => {
    const ci = read('.gitlab-ci.yml');
    expect(ci).toContain('pnpm install --frozen-lockfile');
    expect(ci).toContain('pnpm run check');
  });

  it('no current file tells anyone to run npm or npx', () => {
    // History (ADRs, decision log, review logs, handoffs, plans) keeps the wording of its day.
    const history = [
      'docs/adr',
      'docs/archive',
      'docs/decision-log.md',
      'docs/review-log.md',
      'docs/HANDOFF.md',
      'docs/NEXT_AGENT_HANDOFF.md',
      'docs/plans',
      'docs/PROJECT-PLAN.md',
      'docs/03_build_plan.md',
      'docs/08_tickets.md',
      'docs/09_implementation_action_plan.md',
      'docs/10_next_phase_vertical_slices.md',
      'review-evidence',
      '.fragments',
      '.scratch',
      '.claude',
      'tests/toolchain-pnpm.test.ts',
    ];
    const out = spawnSync(
      'git',
      [
        'grep',
        '-nE',
        '(^|[^a-zA-Z])(npm (ci|run|install|test|pack)|npx)([^a-zA-Z]|$)',
        '--',
        '.',
        ...history.map((h) => `:!${h}`),
      ],
      { cwd: repoPath('.'), encoding: 'utf8' },
    );
    expect(out.stdout.trim().split('\n').filter(Boolean), 'use pnpm run <name> / pnpm exec').toEqual([]);
  });
});

describe('Python and Node pins agree with CI', () => {
  it('.python-version equals every python image in .gitlab-ci.yml', () => {
    const pin = read('.python-version').trim();
    const images = [...read('.gitlab-ci.yml').matchAll(/image:\s*python:(\S+)/g)].map((m) => m[1]);
    expect(images.length, 'no python image in .gitlab-ci.yml').toBeGreaterThan(0);
    expect([...new Set(images)]).toEqual([pin]);
  });

  it('requirements-docs.txt pins exact versions', () => {
    const lines = read('requirements-docs.txt').split('\n').filter((l) => l.trim() && !l.startsWith('#'));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line, 'pin with ==').toMatch(/^[A-Za-z0-9._-]+==\d+(\.\d+)*$/);
  });

  it('AGENTS.md lists the doctor as the first command', () => {
    const commands = read('AGENTS.md').split('## Commands')[1] ?? '';
    const firstCommand = commands.split('\n').find((l) => l.startsWith('./scripts/') || l.startsWith('pnpm ') || l.startsWith('cd '));
    expect(firstCommand).toMatch(/^\.\/scripts\/doctor\.sh/);
  });
});
