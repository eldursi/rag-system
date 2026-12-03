// Opt-in live suite: the conditional writes of the checkpoint against real S3. It runs only with
//   RAG_LIVE_BUCKET=<dev corpus bucket> AWS_PROFILE=<dev profile> pnpm exec vitest run ingestion/tests/live
// and is skipped otherwise. Every object sits under a test-only source name (`live-test-<uuid>`), so it
// cannot meet a real checkpoint, and the suite deletes that prefix at the end. It needs s3:GetObject,
// s3:PutObject, s3:DeleteObject and s3:ListBucket on the bucket. It writes no corpus object.
// Why live: the fakes encode our reading of S3's conditional-write answers (412, 409, and which keys a
// stale ETag refuses); only S3 itself shows that the reading is right.
import { randomUUID } from 'node:crypto';
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { afterAll, describe, expect, it } from 'vitest';
import { CheckpointStore } from '../../aws/checkpoint-store.js';
import { CheckpointConflict, claimCheckpoint, CheckpointOwned } from '../../core/checkpoint-claim.js';

const BUCKET = process.env.RAG_LIVE_BUCKET;
const SOURCE = `live-test-${randomUUID()}`;
const PREFIX = `ingestion-state/${SOURCE}/`;

describe.skipIf(!BUCKET)('checkpoint on real S3', () => {
  const s3 = new S3Client({ region: process.env.AWS_REGION ?? 'eu-west-1' });
  const store = () => new CheckpointStore(s3, BUCKET!, SOURCE);

  afterAll(async () => {
    for (;;) {
      const listed = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: PREFIX }));
      const keys = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
      if (keys.length === 0) break;
      await s3.send(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: keys } }));
    }
  });

  it('2 writers claim 1 new checkpoint and exactly 1 wins', async () => {
    const scope = 'group/two-writers';
    const results = await Promise.allSettled(['writer-a', 'writer-b'].map((name) => claimCheckpoint(store(), scope, name, '2999-01-01T00:00:00Z')));
    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    // The loser met the winner's object (a conflict on the write, or the live claim on the read).
    expect(lost[0]!.reason instanceof CheckpointConflict || lost[0]!.reason instanceof CheckpointOwned).toBe(true);
    const stored = JSON.parse((await store().read(scope)).body!) as { claim: { invocation: string } };
    expect(['writer-a', 'writer-b']).toContain(stored.claim.invocation);
  });

  it('a second creator with IfNoneMatch is refused and the first body stays', async () => {
    const scope = 'group/if-none-match';
    await store().write(scope, 'first', null);
    await expect(store().write(scope, 'second', null)).rejects.toBeInstanceOf(CheckpointConflict);
    expect((await store().read(scope)).body).toBe('first');
  });

  it('a write with a stale ETag is refused', async () => {
    const scope = 'group/stale-write';
    const first = await store().write(scope, 'one', null);
    await store().write(scope, 'two', first);
    await expect(store().write(scope, 'three', first)).rejects.toBeInstanceOf(CheckpointConflict);
    expect((await store().read(scope)).body).toBe('two');
  });

  it('an IfMatch delete refuses a stale ETag and keeps the object', async () => {
    const scope = 'group/stale-delete';
    const first = await store().write(scope, 'one', null);
    const current = await store().write(scope, 'two', first);
    await expect(store().delete(scope, first)).rejects.toBeInstanceOf(CheckpointConflict);
    expect((await store().read(scope)).body).toBe('two');
    await store().delete(scope, current);
    expect(await store().read(scope)).toEqual({ body: null, etag: null });
  });

  it('the listing returns the scopes of this test source only', async () => {
    const names: string[] = [];
    for await (const name of store().listProjectsOrSpaces()) names.push(name);
    expect(names.every((n) => n.startsWith('group/'))).toBe(true);
  });
});
