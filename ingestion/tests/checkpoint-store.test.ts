// Twin of test_checkpoint_store.py: conditional checkpoints prevent competing workers from losing state.
// The fake S3 throws the real SDK v3 errors (`NoSuchKey`; a 412 as the client surfaces it).
import { describe, expect, it } from 'vitest';
import { CheckpointConflict } from '../core/checkpoint-claim.js';
import { CheckpointStore } from '../aws/checkpoint-store.js';
import { FakeS3, preconditionFailed } from './support/fake-s3.js';

describe('ScopeCheckpointStoreTest', () => {
  it('stale writer cannot replace the newer checkpoint', async () => {
    const store = new CheckpointStore(new FakeS3(), 'corpus', 'gitlab');
    expect(await store.read('group/project')).toEqual({ body: null, etag: null });
    const first = await store.write('group/project', 'first', null);
    await store.write('group/project', 'newer', first);
    await expect(store.write('group/project', 'unreadable', first)).rejects.toBeInstanceOf(CheckpointConflict);
    expect((await store.read('group/project')).body).toBe('newer');
  });

  it('scope paths are encoded and distinct', async () => {
    const client = new FakeS3();
    const store = new CheckpointStore(client, 'corpus', 'gitlab');
    await store.write('a/b', 'one', null);
    await store.write('a/b-2', 'two', null);
    expect(new Set(client.objects.keys())).toEqual(new Set([
      'ingestion-state/gitlab/scopes/a%2Fb.json',
      'ingestion-state/gitlab/scopes/a%2Fb-2.json',
    ]));
  });

  it('two creators cannot both claim a new scope', async () => {
    const store = new CheckpointStore(new FakeS3(), 'corpus', 'gitlab');
    await store.write('group/project', 'first', null);
    await expect(store.write('group/project', 'second', null)).rejects.toBeInstanceOf(CheckpointConflict);
    expect((await store.read('group/project')).body).toBe('first');
  });

  it('cleanup lists scopes and cannot delete a changed checkpoint', async () => {
    const store = new CheckpointStore(new FakeS3(), 'corpus', 'gitlab');
    const first = await store.write('a/b', 'one', null);
    const current = await store.write('a/b', 'two', first);
    await store.write('c', 'other', null);
    const names = new Set<string>();
    for await (const name of store.listProjectsOrSpaces()) names.add(name);
    expect(names).toEqual(new Set(['a/b', 'c']));
    await expect(store.delete('a/b', first)).rejects.toBeInstanceOf(CheckpointConflict);
    await store.delete('a/b', current);
    expect(await store.read('a/b')).toEqual({ body: null, etag: null });
    expect((await store.read('c')).body).toBe('other');
  });

  // Added (R4): the conditions that reach S3, and every error that means "another writer won".
  it('a new checkpoint is written with IfNoneMatch and an existing one with IfMatch', async () => {
    const s3 = new FakeS3();
    const store = new CheckpointStore(s3, 'corpus', 'gitlab');
    const first = await store.write('p', 'one', null);
    await store.write('p', 'two', first);
    expect(s3.puts.map((p) => [p.IfNoneMatch, p.IfMatch])).toEqual([['*', undefined], [undefined, first]]);
  });

  it('a 412 and a 409 conditional conflict are both a checkpoint conflict', async () => {
    for (const error of [preconditionFailed(), preconditionFailed('ConditionalRequestConflict', 409)]) {
      const s3 = new FakeS3();
      s3.failNextWrite = error;
      await expect(new CheckpointStore(s3, 'corpus', 'gitlab').write('p', 'x', null)).rejects.toBeInstanceOf(CheckpointConflict);
    }
  });

  it('any other S3 error passes through unchanged', async () => {
    const s3 = new FakeS3();
    s3.failNextWrite = preconditionFailed('SlowDown', 503);
    await expect(new CheckpointStore(s3, 'corpus', 'gitlab').write('p', 'x', null)).rejects.toMatchObject({ name: 'SlowDown' });
  });

  it('a delete with a stale ETag is a checkpoint conflict and keeps the object', async () => {
    const s3 = new FakeS3();
    const store = new CheckpointStore(s3, 'corpus', 'gitlab');
    const first = await store.write('p', 'one', null);
    await store.write('p', 'two', first);
    await expect(store.delete('p', first)).rejects.toMatchObject({ name: 'CheckpointConflict', projectOrSpace: 'p' });
    expect((await store.read('p')).body).toBe('two');
  });

  it('the listing follows its pages and refuses a key no scope writes', async () => {
    const s3 = new FakeS3();
    s3.pageSize = 1;
    const store = new CheckpointStore(s3, 'corpus', 'gitlab');
    for (const name of ['a', 'b', 'c']) await store.write(name, name, null);
    const names: string[] = [];
    for await (const name of store.listProjectsOrSpaces()) names.push(name);
    expect(names.sort()).toEqual(['a', 'b', 'c']);
    for (const key of ['ingestion-state/gitlab/scopes/notes.txt', 'ingestion-state/gitlab/scopes/a%2fb.json', 'ingestion-state/gitlab/scopes/.json']) {
      const bad = new FakeS3();
      bad.objects.set(key, { body: new Uint8Array(), etag: '"1"' });
      await expect((async () => { for await (const _ of new CheckpointStore(bad, 'corpus', 'gitlab').listProjectsOrSpaces()); })())
        .rejects.toMatchObject({ name: 'CheckpointKeyInvalid' });
    }
  });
});
