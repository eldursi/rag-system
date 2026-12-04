// The ingestion Lambdas are TypeScript (ADR-0025): no Python file may come back under ingestion/.
import { describe, expect, it } from 'vitest';
import { repoPath, walkFiles } from './support/repo.js';

describe('ingestion has no Python', () => {
  it('no file under ingestion/ ends in .py', () => {
    expect(walkFiles(repoPath('ingestion'), (name) => name.endsWith('.py'))).toEqual([]);
  });
});
