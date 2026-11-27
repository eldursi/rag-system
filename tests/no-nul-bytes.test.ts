// No source file under src/ contains a NUL byte: tsc and grep treat such a file as binary.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { repoPath, walkFiles } from './support/repo.js';

describe('source hygiene', () => {
  it('no source file under src/ contains a NUL byte', () => {
    const files = walkFiles(repoPath('src'));
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((file) => readFileSync(file).includes(0))).toEqual([]);
  });
});
