// The evaluation is TypeScript (D-300): no Python file may come back under eval/.
import { describe, expect, it } from 'vitest';
import { repoPath, walkFiles } from './support/repo.js';

describe('evaluation has no Python', () => {
  it('no file under eval/ ends in .py', () => {
    expect(walkFiles(repoPath('eval'), (name) => name.endsWith('.py'))).toEqual([]);
  });
});
