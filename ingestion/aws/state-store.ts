// The scope state file in the corpus bucket: `ingestion-state/<source>/<encodeURIComponent(scope)>.json`, outside
// every indexed prefix (spec 2.2). Every write is `If-Match` on the ETag of the previous write, or
// `If-None-Match: *` for the first, so 2 writers cannot both win (spec 2.8). The loser gets `StateConflict`.
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { isMissingKey, refusalStatus, type S3Sender } from './s3-conditional.js';

/** The state file changed under this call, was deleted, or already exists: another writer got there first. */
export class StateConflict extends Error {
  constructor(readonly source: string, readonly scope: string, options?: { cause?: unknown }) {
    super(`state of ${source} scope ${scope} changed under this call`, options);
    this.name = 'StateConflict';
  }
}

/** A key under `ingestion-state/<source>/` that no scope writes. */
export class StateKeyInvalid extends Error {
  constructor(key: string) {
    super(`invalid state key: ${key}`);
    this.name = 'StateKeyInvalid';
  }
}

export type StateRead = { body: string; etag: string } | { body: null };

const STATE_ROOT = 'ingestion-state/';

export class StateStore {
  constructor(private readonly s3: S3Sender, private readonly bucket: string) {}

  private prefix(source: string): string {
    return `${STATE_ROOT}${source}/`;
  }

  private key(source: string, scope: string): string {
    return `${this.prefix(source)}${encodeURIComponent(scope)}.json`;
  }

  /** The state file and its ETag, or `{body: null}` when the scope has none. */
  async read(source: string, scope: string): Promise<StateRead> {
    try {
      const out = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.key(source, scope) }));
      return { body: await out.Body!.transformToString('utf-8'), etag: out.ETag! };
    } catch (e) {
      if (isMissingKey(e)) return { body: null };
      throw e;
    }
  }

  /** Write the state file: `If-Match: etag`, or `If-None-Match: *` when `etag` is `null`. Returns the new ETag. */
  async write(source: string, scope: string, body: string, etag: string | null): Promise<string> {
    try {
      const out = await this.s3.send(new PutObjectCommand({
        Bucket: this.bucket, Key: this.key(source, scope), Body: body, ContentType: 'application/json',
        ...(etag !== null ? { IfMatch: etag } : { IfNoneMatch: '*' }),
      }));
      return out.ETag!;
    } catch (e) {
      if (refusalStatus(e, etag !== null) !== null) throw new StateConflict(source, scope, { cause: e });
      throw e;
    }
  }

  /** Delete the state file if it still has this ETag. */
  async delete(source: string, scope: string, etag: string): Promise<void> {
    try {
      await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.key(source, scope), IfMatch: etag }));
    } catch (e) {
      if (refusalStatus(e, true) !== null) throw new StateConflict(source, scope, { cause: e });
      throw e;
    }
  }

  /** The scope names that have a state file for this source, decoded (`a%2Fb` is `a/b`). */
  async *listScopes(source: string): AsyncGenerator<string> {
    const prefix = this.prefix(source);
    let token: string | undefined;
    do {
      const page = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const item of page.Contents ?? []) yield this.scopeOf(source, item.Key!);
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }

  private scopeOf(source: string, key: string): string {
    const encoded = key.slice(this.prefix(source).length, -'.json'.length);
    let scope = '';
    try { scope = decodeURIComponent(encoded); } catch { /* a malformed escape: the key is invalid, below */ }
    // A key that does not round-trip is not one of ours (wrong extension, a nested path, a bad escape, no name).
    if (!key.endsWith('.json') || scope === '' || this.key(source, scope) !== key) throw new StateKeyInvalid(key);
    return scope;
  }
}
