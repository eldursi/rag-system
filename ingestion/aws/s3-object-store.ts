// The engine's S3 store, shared by every source: 1 object store over 1 bucket. The content type follows the
// key's extension. The S3 client comes in from the handler, so tests pass a hand-written fake.
import { DeleteObjectCommand, GetObjectCommand, NoSuchKey, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { contentTypeFor } from '../core/engine-state.js';
import type { ObjectStore } from '../core/engine-run.js';

/** The part of `S3Client` the import path uses. */
export type S3Sender = Pick<S3Client, 'send'>;

export class S3ObjectStore implements ObjectStore {
  constructor(private readonly s3: S3Sender, private readonly bucket: string) {}

  async get(key: string): Promise<Uint8Array | null> {
    try {
      const out = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return await out.Body!.transformToByteArray();
    } catch (e) {
      if (e instanceof NoSuchKey) return null;
      throw e;
    }
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentTypeFor(key) }));
  }

  async delete(key: string): Promise<void> {
    // S3 DeleteObject is idempotent (deleting a missing key returns 204): safe for re-runs.
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
