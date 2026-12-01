// The query Lambda reads its environment in 1 place: `createProductionApp` (src/compose.ts) hands
// `process.env` to `readQuerySettings` (contracts/query-settings.ts). Any other `process.env` read in
// src/ would bypass the settings rows and their checks. This reads source text: a read of the global
// has no runtime link a test could observe.
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO, repoPath, walkFiles } from './support/repo.js';

// The only files in src/ that may read process.env.
const ALLOWED = new Set([
  // The query Lambda: the default argument of createProductionApp, passed to readQuerySettings.
  'src/compose.ts',
  // The feedback email Lambda (FeedbackNotifyFn): its own wiring file and its own env (src/AGENTS.md).
  'src/implementations/notify/feedback-notify-entry.ts',
]);

describe('no process.env read in src/ outside the settings reader', () => {
  it('only the allowed wiring files read process.env', () => {
    const readers = walkFiles(repoPath('src'), (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .filter((file) => /process\.env/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(REPO, file));
    expect(readers.length, 'the scan found the compose.ts read').toBeGreaterThan(0);
    expect(readers.filter((file) => !ALLOWED.has(file))).toEqual([]);
  });

  it('compose.ts reads process.env once, as the default argument of createProductionApp', () => {
    expect(readFileSync(repoPath('src/compose.ts'), 'utf8').match(/process\.env/g)).toHaveLength(1);
  });
});
