// An in-memory S3 with ETags and conditional writes. It answers the S3 commands the import path sends, and
// it throws the real SDK v3 error classes built with their constructors: `NoSuchKey`, and the 412 that the
// client raises for a failed precondition. S3 has no modeled class for that 412: the deserializer builds an
// `S3ServiceException` whose `name` is the error code and whose `$metadata.httpStatusCode` is the status
// (read in node_modules/@aws-sdk/client-s3, 3.1183).
import {
  DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, NoSuchKey, PutObjectCommand, S3ServiceException,
} from '@aws-sdk/client-s3';
import type { S3Sender } from '../../aws/s3-object-store.js';

/** The error S3 answers when a conditional write or delete loses (`code` and `status` default to 412). */
export function preconditionFailed(code = 'PreconditionFailed', status = 412): S3ServiceException {
  return new S3ServiceException({
    name: code, $fault: 'client', $metadata: { httpStatusCode: status }, message: 'At least one of the pre-conditions you specified did not hold',
  });
}

interface Stored { body: Uint8Array; etag: string }

export interface PutInput { Key: string; IfMatch?: string; IfNoneMatch?: string; ContentType?: string }

export class FakeS3 {
  readonly objects = new Map<string, Stored>();
  readonly gets: { Bucket?: string; Key?: string }[] = [];
  readonly puts: PutInput[] = [];
  readonly deletes: { Key: string; IfMatch?: string }[] = [];
  /** The next PutObject throws this. */
  failNextWrite: Error | null = null;
  /** Keys per ListObjectsV2 page (0: all in 1 page). */
  pageSize = 0;
  private revision = 0;

  readonly send = (async (command: unknown): Promise<any> => {
    if (command instanceof GetObjectCommand) {
      this.gets.push({ Bucket: command.input.Bucket, Key: command.input.Key });
      return this.get(command.input.Key!);
    }
    if (command instanceof PutObjectCommand) return this.put(command.input as PutInput & { Body: string | Uint8Array });
    if (command instanceof DeleteObjectCommand) return this.remove(command.input as { Key: string; IfMatch?: string });
    if (command instanceof ListObjectsV2Command) return this.list(command.input.Prefix ?? '', command.input.ContinuationToken);
    throw new Error(`FakeS3 does not answer ${(command as object).constructor.name}`);
  }) as unknown as S3Sender['send'];

  private get(key: string) {
    const found = this.objects.get(key);
    if (!found) throw new NoSuchKey({ message: 'The specified key does not exist.', $metadata: { httpStatusCode: 404 } });
    return {
      ETag: found.etag,
      Body: { transformToByteArray: async () => found.body, transformToString: async () => new TextDecoder().decode(found.body) },
    };
  }

  private put(input: PutInput & { Body: string | Uint8Array }) {
    this.puts.push({ Key: input.Key, IfMatch: input.IfMatch, IfNoneMatch: input.IfNoneMatch, ContentType: input.ContentType });
    if (this.failNextWrite) {
      const error = this.failNextWrite;
      this.failNextWrite = null;
      throw error;
    }
    const previous = this.objects.get(input.Key);
    if ((input.IfNoneMatch === '*' && previous) || (input.IfMatch !== undefined && previous?.etag !== input.IfMatch)) throw preconditionFailed();
    this.revision += 1;
    const etag = `"${this.revision}"`;
    this.objects.set(input.Key, { body: typeof input.Body === 'string' ? new TextEncoder().encode(input.Body) : input.Body, etag });
    return { ETag: etag };
  }

  private remove(input: { Key: string; IfMatch?: string }) {
    this.deletes.push({ Key: input.Key, IfMatch: input.IfMatch });
    if (input.IfMatch !== undefined && this.objects.get(input.Key)?.etag !== input.IfMatch) throw preconditionFailed();
    this.objects.delete(input.Key);
    return {};
  }

  private list(prefix: string, token: string | undefined) {
    const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
    const start = token ? Number(token) : 0;
    const end = this.pageSize > 0 ? start + this.pageSize : keys.length;
    return {
      Contents: keys.slice(start, end).map((Key) => ({ Key })),
      IsTruncated: end < keys.length,
      NextContinuationToken: end < keys.length ? String(end) : undefined,
    };
  }
}
