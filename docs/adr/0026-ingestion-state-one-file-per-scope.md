# ADR-0026 - Ingestion keeps the state of each project or space in 1 file

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** Ingestion keeps everything it remembers about 1 GitLab project or 1 Confluence space in 1 JSON state file in S3, and every write to that file and to the corpus is conditional on an ETag.
- **Decided by:** owner

## Context

Ingestion copies GitLab and Confluence pages into the corpus bucket and asks the Knowledge Base to index them. Three terms are used below. A **scope** is 1 GitLab project or 1 Confluence space. The **state file** is the 1 JSON object per scope in S3 that holds everything the sync remembers about that scope. The **lease** is the owner mark inside the state file. **Version identity** names 1 real version of 1 document.

An import must know what it wrote last time, so that it writes only changed content, deletes removed documents and survives a crash. It also must stop 2 concurrent calls from writing the same scope. The Lambdas run in parallel and can stop at any point, so a call can die between writing the body of a document and writing its metadata file. The Knowledge Base then sees a body with no metadata file, or a new body with a stale metadata file.

A design that needs a second store, or that blocks indexing after every crash, costs an extra source of truth to keep in step, or stops search from seeing new content while a source is down. The design below keeps 1 object per scope, fenced by 1 ETag chain, and lets indexing continue after a crash.

The write order relies on how the Bedrock Knowledge Base treats a half-written pair. A check on the dev Knowledge Base ran 7 cases with 1 ingestion job each. All 5 premises held:

| Premise | Result |
|---|---|
| P1: a metadata-only change applies `deprecated=true` without re-embedding, and `$ne: true` then hides the vector | Holds (cases C4 and C7). |
| P2: a body without a metadata file, a body with a stale metadata file and an orphan metadata file never fail a job | Holds. Every job was `COMPLETE` with 0 failed documents. |
| P3: the Knowledge Base never serves content that its own metadata file marks deprecated | Holds. A new body with an old `deprecated: true` file is indexed and hidden. A body with no file is indexed as live. |
| P4: `$ne: true` returns a vector that has no `deprecated` key | Yes. Its attributes hold no title or URL, so the passage code uses the S3 location. |
| P5: identical bytes rewritten cost a re-embedding | No. The Knowledge Base skips unchanged content: 0 re-embeddings in 2 runs. The adopt rule below is a saving, not a must. Caveat: the test used a 98-byte body. |

The per-file quota "Ingestion job file size with text content" is 50 (quota code `L-3EF72321`, not adjustable). The API gives no unit; the unit is [VERIFY].

## Decision

Spec and tickets: `.scratch/ingestion-redesign/`.

### State

1. Each scope has 1 state file at `ingestion-state/<source>/<URL-encoded scope>.json` in the corpus bucket. The key lies outside every indexed prefix. The file is written with stable JSON, so its bytes change only when its content changes. It has no format version number: a strict parser fails closed on any other shape.
2. The file holds: the change cursor; per document the version identity, and the SHA-256 and ETag of the body and of the metadata file; held-back records; failure counts; the saved listing of a paused call; the lease; the in-flight keys of the current batch; the keys to refetch.
3. Keys in the file are relative to the scope prefix. A state file can never name a key outside its scope.
4. The importer logs `stateBytes` on every call. No size limit applies until the size is measured.

### Writes

1. Every state write is conditional: `If-Match` on the ETag of the previous write, `If-None-Match: *` for the first. A refused write ends the call with `ScopeOwned`.
2. Every corpus write is conditional. A known stored ETag uses `If-Match`. A new object uses `If-None-Match: *`. An in-flight or refetch key uses `HEAD` first, then a conditional write. After a refusal (412), the importer reads the object's ETag. If it equals the MD5 of the bytes the importer meant to write, the importer adopts it and writes nothing. Otherwise it throws `CorpusWriteRefused`. The bucket uses SSE-S3 and single-part writes, so the ETag is the MD5 of the bytes. Tests pin both facts.
3. A call takes the lease lazily, in its first state write. An unchanged scope costs 1 state read and 0 writes. Every normal exit clears the lease in its last state write. `expiresAt` is the call start plus the remaining Lambda time plus 60 seconds.
4. Write order inside 1 document makes a half-written pair safe to index:
   - a new version that is deprecated: metadata file first, then body;
   - removal: body first, then metadata file;
   - anything else: body first, then metadata file.
5. A batch has up to 25 documents. The state file lists the batch's keys as in-flight before the first corpus write of those keys. A state file therefore exists before any corpus object of its scope.
6. After a crash, the next call moves the in-flight keys to `refetch`, empties `inFlight` and logs `RAG_INGEST_RECOVERED`. It deletes nothing and it does not block indexing. The next read of a refetch key skips the write gate: `HEAD` each object, adopt it when the ETag equals the MD5 of the new bytes, otherwise write conditionally.
7. Recovery is by refetch from the source. No bytes are staged outside the corpus.
8. During the removals of a call, the state keeps the stored entries of the keys that are not yet removed and saves no fetching stage. A call that stops there lists again and removes the rest.
9. A `refetch` key whose new read is held back, with nothing stored, has its leftover objects deleted (`HEAD`, body first) and leaves `refetch`. A withdrawn `refetch` key stays in `refetch` until its next write.

### Version identity, inventory and delta

1. Every record in `docs`, `heldBack` and `failures` has a real version identity. It is never empty or unknown. GitLab uses the blob id. Confluence uses `<version>:<0 or 1 for the deprecated label>:<first 8 hex of SHA-256 of the title>`. The parent id is not part of it.
2. A GitLab path that a compare names has no blob id before its read. If that read fails, the record gets `commit:<head sha>`. A `commit:` value never equals a listed blob id. A path that a compare names is always read.
3. A listing is a complete **inventory** (a tree walk, a full Confluence listing) or a **delta** (a GitLab compare). Only an inventory drops a record because nobody listed the key. After a delta, a record goes only on an explicit removal or a successful read.

### Failures and held-back documents

1. A document that fails to read in 3 import runs in a row is held back with reason `unread-3-runs`. The count rises once per document per import run. A success resets it. A failed listing neither counts nor resets. The import counts as complete and the scope is marked partial; the held-back alarm and email stay.
2. The importer retries every `unread-3-runs` document once on every scheduled import. A success releases it. A failure keeps it held back, with no new alarm.
3. A document held back for `not-utf8`, `metadata-malformed` or `metadata-over-budget` is not read again while the listed version identity equals the record's.
4. The importer sets no size cap on a document body. The Bedrock per-file quota applies (50, unit [VERIFY]).

### Removal

1. A removed project or space is deleted by S3 prefix: list, then delete in batches of 1,000 keys. The state file is deleted last, with `If-Match`.
2. Cleanup takes the lease of a removed scope with a conditional state write before it deletes anything. Its lease invocation is `cleanup:<import owner>`, so a later cleanup call of the same import recognises it and resumes.
3. A scope whose state file holds a live lease of anyone else is deferred, not cleaned. A late importer call for a scope under the cleanup's lease fails with `ScopeOwned`.
4. ImportSource runs cleanup only after a clean Map (no child answered `unsafe`) and loops while cleanup answers `more`. When cleanup ends `done` with a deferred scope, the run takes the failure path with error name `CleanupDeferred`. It sends no index request. The next scheduled import tries again.
5. The allowlist parser rejects a path that is a `/`-prefix of another path. Cleanup refuses a removed scope that overlaps a configured one (`CleanupUnsafe`).

### Not part of the design

- There is no checkpoint claim, no repair of a torn claim, no `unrepaired` count and no `UnrepairedClaims` error. A possible half-written pair does not block indexing.
- The 2 sample generators do not exist; the sample files are plain fixtures.
- "Reset 1 scope" is a manual RUNBOOK procedure (pause, drain, delete the scope's prefix and its state file, resume), with no script.
- The D-267 step-time synth rule stays until the step time is measured.

### Options not chosen

We considered the research designs that use only native AWS parts for state. We did not choose them for these reasons:

- **1 DynamoDB item per document (research design C).** DynamoDB would hold the version, hashes and status of each document. It adds a second source of truth: an S3 object that someone deletes by hand or restores stays "written" in the item, and only an S3 listing finds it. Removal must clean 2 stores. The pending mark is the in-flight list in another place. The item also cannot fence a late S3 write. Sparse items for counters would work, but they split the state in 2 places.
- **The bucket is the only state (research designs A and Y).** The stored objects would be the state, compared by ETag. It needs 1 `HEAD` per document on a full walk, and Confluence would have to rebuild each metadata file from listings that may lack fields. It keeps a dirty flag that blocks indexing after a crash. It also needs 3 live behaviours proven first.
- **Option X: staged batch.** Stage the new bytes outside the corpus and finish a pending batch after a crash. It costs 1 extra write per changed object and a lifecycle rule. We did not choose it because the dev check shows that a half-written pair is safe to index.
- **Option Z: refetch with indexing blocked until it succeeds.** A crash while the source is down would block indexing. We did not choose it because the pair is safe to index, so indexing goes on.

The state file keeps the state of a scope in 1 object, fenced by 1 ETag chain. S3 and its conditional writes are native AWS parts. No new service or dependency is added.

## Consequences

- **1 source of truth per scope.** The state file and the corpus objects of a scope are the only state. No second store needs cleaning on removal.
- **No new service or dependency.** The design uses S3 conditional writes only.
- **Indexing never waits for recovery.** After a crash the next call refetches from the source; a half-written pair is safe to index.
- **Recovery costs source reads.** Recovery is by refetch, with no staged copy, so a crashed batch of up to 25 documents is read from the source again.
- **Concurrent calls are fenced.** A refused state write ends a call with `ScopeOwned`, and cleanup of a scope with a live lease of anyone else is deferred to the next scheduled import.
- **The state file has no size limit yet.** The importer logs `stateBytes` so the size can be measured.
- **The ETag rule depends on the bucket settings.** The bucket must keep SSE-S3 and single-part writes; tests pin both.
- The language of ingestion is set in [ADR-0025](0025-ingestion-runs-on-nodejs.md) and the workflows in [ADR-0022](0022-queue-driven-ingestion-after-each-source-export.md).
- We revisit this decision if the state file size grows large enough to matter, or if the Knowledge Base starts to fail or to serve content from a half-written pair.
