// The Jira live tier was deleted (D-47). This guard keeps it deleted: re-adding it starts from a
// new ticket. The `jira-key` identifier kind is NOT part of the tier and stays.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from './support/live-docs.js';

const ROOTS = ['src', 'infra', 'tests', 'contracts', 'eval', 'scripts', 'frontend/packages', 'frontend/apps'];
const SKIP = new Set(['node_modules', 'cdk.out', 'dist', 'build', '.git', '__pycache__']);
const FORBIDDEN = /LiveDataPort|JiraLiveData|NoopLiveData|FakeLiveData|liveDegraded|['"`]live\/|JIRA_/;

function* walk(dir: string): Generator<string> {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    if (SKIP.has(n)) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx|mjs|js|py|json|html|md)$/.test(n)) yield p;
  }
}

describe('no Jira live tier', () => {
  it('leaves no live-tier identifier in code, tests, contracts or frontend', () => {
    const self = repoPath('tests/no-live-tier.test.ts');
    const hits: string[] = [];
    for (const root of ROOTS) {
      for (const f of walk(repoPath(root))) {
        if (f === self) continue;
        readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
          if (FORBIDDEN.test(line)) hits.push(`${f}:${i + 1}`);
        });
      }
    }
    expect(hits).toEqual([]);
  });
});
