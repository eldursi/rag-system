// The 1 way a test makes a CDK `App`. An `App` without an `outdir` synthesizes into a new
// `os.tmpdir()/cdk.outXXXXXX` folder (about 44 MB) that nothing removes (ticket 82, D-232). Each call
// here gets its own folder, so parallel vitest workers never share one, and the folders go when the
// test file ends. `tests/test-app-outdir.test.ts` fails on an App without an outdir anywhere in tests/.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { App, type AppProps } from 'aws-cdk-lib';

const outdirs: string[] = [];

afterAll(() => {
  for (const dir of outdirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A fresh outdir that is removed when the test file ends (for code that builds its own `App`, such as `buildApp`). */
export function testOutdir(): string {
  const outdir = mkdtempSync(join(tmpdir(), 'rag-synth-'));
  outdirs.push(outdir);
  return outdir;
}

export const testApp = (props: AppProps = {}): App => new App({ ...props, outdir: props.outdir ?? testOutdir() });
