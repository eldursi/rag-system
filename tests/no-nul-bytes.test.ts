import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : [path];
  });
}

describe('source hygiene', () => {
  it('no source file under src/ contains a NUL byte', () => {
    const offenders = sourceFiles('src').filter((file) => readFileSync(file).includes(0));
    expect(offenders).toEqual([]);
  });
});
