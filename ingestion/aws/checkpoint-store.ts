// Conditional storage of 1 checkpoint per project or space (R4). A write is `IfNoneMatch: '*'` for a new
// checkpoint and `IfMatch: <ETag read last>` for an existing one, so 2 writers cannot both win. S3 answers
// a lost race with 412 `PreconditionFailed`; 2 simultaneous conditional writes can also get 409
// `ConditionalRequestConflict`. Both mean "another writer changed the checkpoint".
import {
  DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, NoSuchKey, PutObjectCommand,
} from '@aws-sdk/client-s3';
import { CheckpointConflict, type CleanupCheckpointStore, type StoredCheckpoint } from '../core/checkpoint-claim.js';
import type { S3Sender } from './s3-object-store.js';

/** A key under `ingestion-state/<source>/scopes/` that no project or space writes. */
export class CheckpointKeyInvalid extends Error {
  constructor(key: string) {
    super(`invalid project or space checkpoint key: ${key}`);
    this.name = 'CheckpointKeyInvalid';
  }
}

const isPreconditionFailure = (e: unknown): boolean => {
  const error = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return error.name === 'PreconditionFailed' || error.name === 'ConditionalRequestConflict'
    || error.$metadata?.httpStatusCode === 412 || error.$metadata?.httpStatusCode === 409;
};

export class CheckpointStore implements CleanupCheckpointStore {
  private readonly prefix: string;

  constructor(private readonly s3: S3Sender, private readonly bucket: string, source: string) {
    this.prefix = `ingestion-state/${source}/scopes/`;
  }

  private key(projectOrSpace: string): string {
    return `${this.prefix}${encodeURIComponent(projectOrSpace)}.json`;
  }

  async read(projectOrSpace: string): Promise<StoredCheckpoint> {
    try {
      const out = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.key(projectOrSpace) }));
      return { body: await out.Body!.transformToString('utf-8'), etag: out.ETag ?? null };
    } catch (e) {
      if (e instanceof NoSuchKey) return { body: null, etag: null };
      throw e;
    }
  }

  async write(projectOrSpace: string, body: string, etag: string | null): Promise<string> {
    try {
      const out = await this.s3.send(new PutObjectCommand({
        Bucket: this.bucket, Key: this.key(projectOrSpace), Body: body, ContentType: 'application/json',
        ...(etag !== null ? { IfMatch: etag } : { IfNoneMatch: '*' }),
      }));
      return out.ETag!;
    } catch (e) {
      if (isPreconditionFailure(e)) throw new CheckpointConflict(projectOrSpace, { cause: e });
      throw e;
    }
  }

  async *listProjectsOrSpaces(): AsyncGenerator<string> {
    let token: string | undefined;
    do {
      const page = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: this.prefix, ContinuationToken: token }));
      for (const item of page.Contents ?? []) {
        const key = item.Key!;
        if (!key.endsWith('.json')) throw new CheckpointKeyInvalid(key);
        const projectOrSpace = decodeURIComponent(key.slice(this.prefix.length, -'.json'.length));
        if (!projectOrSpace || this.key(projectOrSpace) !== key) throw new CheckpointKeyInvalid(key);
        yield projectOrSpace;
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }

  async delete(projectOrSpace: string, etag: string): Promise<void> {
    try {
      await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.key(projectOrSpace), IfMatch: etag }));
    } catch (e) {
      if (isPreconditionFailure(e)) throw new CheckpointConflict(projectOrSpace, { cause: e });
      throw e;
    }
  }
}
