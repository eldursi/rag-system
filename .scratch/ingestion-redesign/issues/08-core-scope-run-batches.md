# 08 - Scope run B: batches, write order, recovery

Status: ready-for-agent
Blocked by: 07
Spec: ../spec.md (sections 2.3 steps 7 to 10, 2.7; DR-3, DR-5, DR-10; RQ-108)

## What to build
The second part of `ingestion/core/scope-run.ts`. Ports as in ticket 07, plus `CorpusStore` (ticket 04).
- Apply removals, then fetch and write the pending refs in batches of 25 (spec 2.7): read each document (time check before each read, DR-5), `assertOwner`, state write with `inFlight` before the first corpus write (DR-10), the conditional operations in write order (DR-3 including `HEAD` for `refetch` keys and the adopt rule), state write with the result.
- A batch that fetched its documents finishes its writes even if the time is up.
- Unread documents go through `countFailure` (ticket 06); held-back retries go through `retryHeldBack`. The end of the call: cursor, `complete` with `partial`, or `failed` with `DocumentReadFailed`. A failed retry does not make the import incomplete.
- Errors: a refused corpus write that cannot be adopted is `CorpusWriteRefused` (set `name`). The state keeps `inFlight` then.
- Log `RAG_INGEST_HELD_BACK` when a document becomes held back (no line for a failed retry) and the `RAG_INGEST_SCOPE_DONE` line with `stateBytes`. No log line and no error message carries document text.
- Architecture rule (RQ-108): `scope-run.ts`, `plan.ts`, `state.ts` import no file named `gitlab-*` or `confluence-*` and no source package. A test reads the import graph.

Failing tests first (RQ-18, RQ-54, RQ-55, RQ-58, RQ-59, RQ-60, RQ-61, RQ-64, RQ-108), with the fakes of ticket 04 and a fake adapter:
- **third source (RQ-108):** a fake adapter for an invented source runs the whole call with no change to the engine; the import-graph test passes;
- crash between body and metadata file (the corpus fake throws after the body put): the state has `inFlight`; the next call moves them to `refetch`, rewrites without the gate, adopts an object whose ETag equals the MD5, clears `refetch`, and never deletes;
- **crash after both corpus writes, before the final state write:** the next call reads the 2 equal ETags and writes nothing;
- a new deprecated version: the metadata file is written before the body; removal deletes the body first; otherwise the body goes first;
- a conditional write refused (an object changed between the state read and the write): `CorpusWriteRefused`, nothing more is written, `inFlight` stays;
- **resume after an earlier batch recorded an unread document:** batch 1 leaves doc X unread with `failures` count 1; the call pauses; the next call resumes the saved listing, does not count X again in the same run, writes the rest, keeps the cursor, and ends `failed` `DocumentReadFailed`;
- **combined cases through the engine (spec 2.6 rule 9):** (a) a key held back as `unread-3-runs`, named by a compare and due for retry, is read once; a failing read keeps the held status, updates `run`, writes no `RAG_INGEST_HELD_BACK` line and leaves the import complete; (b) a delta that names the same key as removed deletes both objects (body first), clears the records and does not read it;
- the read result: an `unread` and a `permanent` outcome store the `v` they carry in `failures` and `heldBack`;
- the 3-run flow end to end: runs A, B, C each leave X unread; run C holds it back, the source is `complete` with `partial`; run D reads X once (retry), a success releases it;
- `assertOwner` throwing `LockLost` stops before the `inFlight` write of the batch;
- time: `shouldStop` true after 2 reads saves the listing and returns `more`; the next call resumes and writes the remaining documents once (RQ-60, RQ-61); `WaitRequired(120)` mid-batch returns `retry` and keeps what was fetched;
- 10,000 documents: a state of that size writes and reads in a test, and `stateBytes` is logged;
- RQ-105 on the engine level: documents with a sentinel text never appear in any log line or error message from a run with failures.

## Done when
- [ ] The failing tests exist, failed for the right reason, and pass.
- [ ] Hand mutation checks: (a) write the body before the metadata file for a deprecated version; (b) `If-None-Match` where the stored ETag exists; (c) skip the adopt rule; (d) skip the recovery gate (write `refetch` keys through the gate); (e) skip `assertOwner` before a batch; (f) write the state after the corpus writes instead of before; (g) move the cursor with an unread document. Each fails a test. Record them in Comments.
- [ ] `scope-run.ts` imports no AWS SDK, reads no env and names no source.
- [ ] Coverage at least 90 % lines and branches.
- [ ] Green checkpoint with test counts.

## Test seam
Fake `StateStore` and `CorpusStore` (ticket 04), fake adapter, fake lock check, fixed clock.

## Comments

- From ticket 07 (2026-12-03): build `runScope` on `startScope` (returns `work` with the lease held; `planned` is not written yet and omits removed keys). Write the fetching stage only with or after the in-flight write of the removals. Use `saveState` per batch and `releaseLease` for the last write. Decide ticket 06 reading 14 (a refetch key held back at an unchanged version). A `refetch` key that a delta does not name is not added as a ref by 07.
