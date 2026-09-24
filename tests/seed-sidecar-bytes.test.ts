// The seed sidecar generator must emit the bytes the real Python exporter emits.
//
// `scripts/gen-seed-sidecars.mjs` claimed to be "byte-identical to common/metadata.py
// serialize_sidecar". It was not. Python's json.dumps(sort_keys=True) sorts keys at EVERY level and
// emits {"booleanValue":false,"type":"BOOLEAN"}; the generator sorted only the outer attribute
// names and left the inner literals in source order. Same JSON, different bytes.
//
// It did not bite - the seed and the exporter write different prefixes and nothing compares them -
// but the stated reason for the property is invariant I1: the sidecar SHA is what gates
// re-embedding, so "these bytes match" is precisely the claim someone builds on later.
//
// GOLDEN is the shared literal. `ingestion/tests/test_sidecar_bytes.py` asserts the Python
// serializer against the same string, so either side drifting turns its own suite red. A literal
// rather than a cross-language call: `npm run check` stays Python-free.
import { describe, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serializeSidecar, sidecarAttributes } from '../scripts/gen-seed-sidecars.mjs';

const SCRIPT_URL = new URL('../scripts/gen-seed-sidecars.mjs', import.meta.url).href;
const SCRIPT_PATH = fileURLToPath(SCRIPT_URL);

const GOLDEN =
  '{"metadataAttributes":{"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}},' +
  '"modified_at":{"value":{"numberValue":123,"type":"NUMBER"}},' +
  '"title":{"value":{"stringValue":"Doc","type":"STRING"}}}}';

describe('seed sidecars serialize exactly as the Python exporter does', () => {
  it('matches the shared golden bytes', () => {
    expect(serializeSidecar({ title: 'Doc', deprecated: false, modified_at: 123 })).toBe(GOLDEN);
  });

  it('sorts nested keys, not just the attribute names', () => {
    // The defect, stated directly: "type" sorts after "booleanValue"/"stringValue"/"numberValue".
    const out = serializeSidecar({ flag: true });
    expect(out).toContain('{"booleanValue":true,"type":"BOOLEAN"}');
    expect(out).not.toContain('{"type":"BOOLEAN","booleanValue":true}');
  });

  it('drops null and undefined rather than emitting a typed null', () => {
    expect(serializeSidecar({ a: 'x', b: null, c: undefined })).toBe(
      '{"metadataAttributes":{"a":{"value":{"stringValue":"x","type":"STRING"}}}}',
    );
  });

  it('is stable: the same attributes always produce the same bytes (I1)', () => {
    const once = serializeSidecar({ z: 1, a: 'x', m: true });
    const again = serializeSidecar({ m: true, z: 1, a: 'x' }); // different insertion order
    expect(again).toBe(once);
  });
});

describe('seed sidecar attributes', () => {
  it('reads the title from front matter and falls back to the filename', () => {
    expect(sidecarAttributes('runbooks/x.md', '---\ntitle: Real Title\n---\nbody').title).toBe('Real Title');
    expect(sidecarAttributes('runbooks/x.md', 'no front matter').title).toBe('x');
  });

  it('marks a document deprecated from either front-matter spelling', () => {
    expect(sidecarAttributes('a.md', '---\ndeprecated: true\n---\n').deprecated).toBe(true);
    expect(sidecarAttributes('a.md', '---\nstatus: deprecated\n---\n').deprecated).toBe(true);
    expect(sidecarAttributes('a.md', '---\ntitle: T\n---\n').deprecated).toBe(false);
  });

  it('assigns a deterministic modified_at so a re-run never re-embeds the corpus (I1)', () => {
    expect(sidecarAttributes('a/b.md', 'x').modified_at).toBe(sidecarAttributes('a/b.md', 'y').modified_at);
    expect(sidecarAttributes('a/b.md', 'x').modified_at).not.toBe(sidecarAttributes('a/c.md', 'x').modified_at);
  });
});

describe('importing the generator does not touch the filesystem', () => {
  it('imports without running main()', async () => {
    // This has to run in a CHILD process. The static import at the top of this file already
    // happened, so if main() still ran at import, the damage would be done before any test body
    // executed and nothing in-process could observe it. Asserting on a fresh interpreter is the
    // only honest way to check.
    //
    // Before the entry guard, importing this module rewrote every file under sample-corpus/ - the
    // same "untestable by construction" shape scripts/deploy-production.ts had.
    const { stdout, stderr } = await new Promise<{ stdout: string; stderr: string }>((resolve) => {
      execFile(
        process.execPath,
        ['--input-type=module', '-e', `await import(${JSON.stringify(SCRIPT_URL)});`],
        { timeout: 30_000 },
        (_e, out, err) => resolve({ stdout: out, stderr: err }),
      );
    });
    // main() announces itself with "wrote N sidecars".
    expect(`${stdout}${stderr}`).not.toContain('wrote');
    expect(stdout.trim()).toBe('');
  });

  it('still generates when run directly', async () => {
    // The guard must not disable the script: it is how the sidecars are produced.
    const { stdout } = await new Promise<{ stdout: string }>((resolve) => {
      execFile(process.execPath, [SCRIPT_PATH], { timeout: 30_000 }, (_e, out) => resolve({ stdout: out }));
    });
    expect(stdout).toMatch(/wrote \d+ sidecars/);
  });
});
