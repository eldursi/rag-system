// The engine's S3 object store (no Python twin: Python used boto3 directly). The fake S3 throws the real SDK
// errors.
import { NoSuchKey, S3ServiceException } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { S3ObjectStore } from '../aws/s3-object-store.js';
import { FakeS3 } from './support/fake-s3.js';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('S3ObjectStoreTest', () => {
  it('a missing key reads as null and another error passes through', async () => {
    const s3 = new FakeS3();
    const store = new S3ObjectStore(s3, 'corpus');
    expect(await store.get('gitlab/r/a.md')).toBeNull();
    const broken = new S3ObjectStore({ send: async () => { throw new S3ServiceException({ name: 'AccessDenied', $fault: 'client', $metadata: { httpStatusCode: 403 } }); } }, 'corpus');
    await expect(broken.get('k.md')).rejects.toMatchObject({ name: 'AccessDenied' });
    expect(new NoSuchKey({ message: 'x', $metadata: {} })).toBeInstanceOf(S3ServiceException);
  });

  it('put then get round trips the bytes and sets the content type from the key', async () => {
    const s3 = new FakeS3();
    const store = new S3ObjectStore(s3, 'corpus');
    await store.put('gitlab/r/a.md', bytes('# a'));
    await store.put('gitlab/r/a.md.metadata.json', bytes('{}'));
    expect(new TextDecoder().decode((await store.get('gitlab/r/a.md'))!)).toBe('# a');
    expect(s3.puts.map((p) => [p.Key, p.ContentType])).toEqual([
      ['gitlab/r/a.md', 'text/markdown; charset=utf-8'],
      ['gitlab/r/a.md.metadata.json', 'application/json'],
    ]);
    expect(s3.gets.every((g) => g.Bucket === 'corpus')).toBe(true);
  });

  it('delete removes the object and deleting a missing key is fine', async () => {
    const s3 = new FakeS3();
    const store = new S3ObjectStore(s3, 'corpus');
    await store.put('k.md', bytes('x'));
    await store.delete('k.md');
    await store.delete('k.md');
    expect(await store.get('k.md')).toBeNull();
  });
});
