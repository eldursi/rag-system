// Twin of test_interrupted_export.py: a batch killed between a body write and its metadata write (ADR-0022,
// review finding 7). The killed import is not indexed: ImportSource's native completion state says
// `interrupted`, and the TypeScript tests check that. The next import repairs the pair before any index
// request. The checkpoint state is written only after every object of the checkpoint, so the next run still
// sees the old SHAs and writes both files again.
import { describe, expect, it } from 'vitest';
import { importAll } from './support/runs.js';
import { FakeAdapter } from './support/sources.js';
import { Store, storedState } from './support/stores.js';

/** Stands in for the Lambda being killed (Sandbox.Timedout). */
class Killed extends Error {}

/** Dies at the first metadata file write, after the body of the same document was written. */
class KillOnMetadata extends Store {
  override async put(key: string, body: Uint8Array): Promise<void> {
    if (key.endsWith('.metadata.json')) throw new Killed(key);
    await super.put(key, body);
  }
}

describe('TestInterruptedExport', () => {
  it('the next export repairs a body written without its metadata file', async () => {
    const v1 = { 'x/a.md': 'A1', 'x/b.md': 'B1' }, v2 = { 'x/a.md': 'A2 changed', 'x/b.md': 'B1' };
    const metadataV2 = { 'x/a.md': '{"t":"x/a.md","v":"2"}' };

    // Reference: a clean run of v1, then a clean run of v2.
    const clean = new Store();
    await importAll(new FakeAdapter(v1), clean);
    await importAll(new FakeAdapter(v2, { metadata: metadataV2 }), clean);

    // The same history, but the v2 run dies after the new body of x/a.md, before its metadata file.
    const torn = new Store();
    await importAll(new FakeAdapter(v1), torn);
    const objectsV1 = new Map(torn.objects);
    const entriesV1 = storedState(torn, new FakeAdapter(v1)).entries;
    const killing = new KillOnMetadata();
    killing.objects = torn.objects;
    Object.assign(killing, { checkpoints: torn.checkpoints });
    await expect(importAll(new FakeAdapter(v2, { metadata: metadataV2 }), killing)).rejects.toBeInstanceOf(Killed);
    expect(torn.text('x/a.md')).not.toBe(objectsV1.get('x/a.md')); // the torn pair: new body...
    expect(torn.text('x/a.md.metadata.json')).toBe(objectsV1.get('x/a.md.metadata.json')); // ...old metadata
    expect(storedState(torn, new FakeAdapter(v1)).entries).toEqual(entriesV1); // the old checkpoint

    // The next import, before any index request, ends with exactly the clean objects.
    await importAll(new FakeAdapter(v2, { metadata: metadataV2 }), torn);
    expect(torn.objects).toEqual(clean.objects);
  });
});
