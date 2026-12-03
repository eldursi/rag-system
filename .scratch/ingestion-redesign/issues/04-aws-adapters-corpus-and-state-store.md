# 04 - AWS adapters: corpus store, state store, live suite

Status: ready-for-agent
Blocked by: none
Spec: ../spec.md (sections 2.7, 2.8, 2.9, 4 K4, K5; DR-1, DR-3)

## What to build
Replace `ingestion/aws/s3-object-store.ts` and `checkpoint-store.ts`.
- `aws/corpus-store.ts`: `get(key)`, `head(key)` (ETag or null), `listPrefix(prefix, token)` and `deleteMany(keys)` (up to 1,000 keys), `put(key, bytes, condition)` returning the new ETag, `delete(key, condition)`.
  `condition` is `{ifNoneMatch: true}` or `{ifMatch: etag}` (delete: `ifMatch` or none). A 412 raises a typed `PreconditionRefused`.
  The adopt rule (DR-3) is not here: it lives in the scope run (ticket 08).
- `aws/state-store.ts`: `read(source, scope)` returning `{body, etag}` or `{body: null}`; `write(source, scope, body, etag | null)` conditional (`If-Match`, or `If-None-Match: *` when null), raising `StateConflict` on 412; conditional `delete`; `listScopes(source)` (decoded scope names from `ingestion-state/<source>/`).
  The key is `ingestion-state/<source>/<encodeURIComponent(scope)>.json`.
- Errors: the installed `@aws-sdk/client-s3` (3.1183.0) exports `NoSuchKey` and `S3ServiceException`, but no class named `PreconditionFailed` or `ConditionalRequestConflict`.
  Check this in `node_modules` first and note it in Comments. The fake throws `NoSuchKey` for a missing key and `S3ServiceException` with `name` `PreconditionFailed` and `$metadata.httpStatusCode` 412, or `name` `ConditionalRequestConflict` and 409, `$fault: 'client'`.
  The store detects a refusal by `name` or `$metadata.httpStatusCode` (as `checkpoint-store.ts` does), never by `instanceof` of a class that does not exist. A 404 on `get` and `head` is `null`.
- A fake S3 in `ingestion/tests/support/fake-s3.ts`: ETag is the MD5 of the bytes, `If-Match` and `If-None-Match` work on put and delete, listing by prefix with continuation, `DeleteObjects` for up to 1,000 keys, and it throws the errors above. A test checks that each fake error is `instanceof S3ServiceException` with the right `name` and status.
- Live suite `ingestion/tests/live/s3.live.test.ts`, opt-in on `RAG_LIVE_BUCKET`, objects under `live-test/` only. It pins:
  1. a single-PUT ETag equals the MD5 of the bytes (SSE-S3 bucket);
  2. `If-None-Match` fails (412) on an existing object and succeeds after a delete marker;
  3. `If-Match` with a stale ETag fails (412); on a deleted object it answers 404 or 409; write down which;
  4. a conditional delete with `If-Match` works, and refuses a stale ETag;
  5. 2 writers on 1 state key with the same ETag: exactly 1 wins.
  Record the real status codes and error names in Comments. The fake must match them.

Failing tests first: the fake's errors have the SDK shape; put twice with `ifNoneMatch` (second refused); `ifMatch` with a stale etag refused; state write with a stale etag raises `StateConflict`; `listScopes` decodes `a%2Fb` to `a/b`.

## Done when
- [ ] The failing tests above exist, failed for the right reason, and pass.
- [ ] The live suite passes on the dev bucket (run it once, paste the counts), and the 5 facts and their status codes are in Comments.
- [ ] The old `s3-object-store.ts` and `checkpoint-store.ts` stay untouched (the old path still uses them); ticket 17 deletes them.
- [ ] `ingestion/aws` imports no `ingestion/core` implementation detail except types (layering test passes).
- [ ] Coverage of the 2 new files at least 90 % lines and branches.
- [ ] Green checkpoint with test counts.

## Test seam
Fake S3 with real SDK error classes. Opt-in live suite on `RAG_LIVE_BUCKET`.

## Comments
