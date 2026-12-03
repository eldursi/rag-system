// The byte and time formats the sync writes and compares: `stableJson` (the same data always gives the
// same text, so the SHA write gate (I1) sees only real changes), `contentSha` and `utcIso`.
import { createHash } from 'node:crypto';

/**
 * Compact JSON with the keys of every object sorted (UTF-16 code unit order). Array order is kept.
 * An `undefined` object value is left out, as `JSON.stringify` does. For plain JSON data only.
 */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : stableJson(v))).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const fields = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`);
    return `{${fields.join(',')}}`;
  }
  const text = JSON.stringify(value);
  if (text === undefined) throw new TypeError(`stableJson cannot write a ${typeof value}`);
  return text;
}

/** sha256 hex of the UTF-8 bytes: the I1 write gate for bodies and metadata files. */
export function contentSha(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * UTC ISO-8601 in whole seconds with a `Z`, the fraction truncated. String order equals time order,
 * which the lock conditions and the last complete sync comparison need. It equals the Step Functions
 * format `ISO_SECONDS` (infra/constructs/sync-steps.ts), because both strings are compared.
 */
export function utcIso(moment: Date): string {
  return `${moment.toISOString().slice(0, 19)}Z`;
}

/**
 * The ETag S3 gives a single-PUT object in an SSE-S3 bucket: the MD5 of the bytes, in double quotes (spec 2.8).
 * The adopt rule of DR-3 compares a `HEAD` ETag with it. A multipart upload would break this.
 */
export function singlePutEtag(bytes: Uint8Array): string {
  return `"${createHash('md5').update(bytes).digest('hex')}"`;
}
