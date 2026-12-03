# 09 - Scope run C: live suite on the dev bucket

Status: ready-for-agent
Blocked by: 08
Spec: ../spec.md (sections 2.7, 2.8, 6 item 6; K3, K4)

## What to build
An opt-in live suite `ingestion/tests/live/scope-run.live.test.ts`, run on `RAG_LIVE_BUCKET` with objects under `live-test/` only. It uses the real `CorpusStore` and `StateStore` (ticket 04) and the real scope run (tickets 07, 08) with a fake adapter.
- Crash between body and metadata file: a store wrapper throws after the body put. A second call recovers: it marks `refetch`, `HEAD`s, adopts or rewrites, and never deletes. Read the real objects and ETags after each step.
- A refused conditional corpus write: an object is changed out of band between the state read and the write. The call throws `CorpusWriteRefused` and the state keeps `inFlight`.
- A lost state-write response with the real store (a wrapper throws after a successful put): the next call carries on.
- A 10,000-document state file: write and read it, run a call with `node --max-old-space-size=300`, record the time, the peak memory and `stateBytes` in Comments (K3).
- Record every real status code and error name that differs from the fake of ticket 04. Fix the fake to match.

## Done when
- [ ] The live suite passes once on the dev bucket. Paste the counts and the timings in Comments.
- [ ] Any difference between the fake and the real S3 is fixed in the fake (with a unit test).
- [ ] The suite is skipped (not failed) when `RAG_LIVE_BUCKET` is unset.
- [ ] No object is left under `live-test/` after the run.
- [ ] Green checkpoint with test counts.

## Test seam
Real S3 on the dev bucket (opt-in).

## Comments

- From ticket 08 (2026-12-03): the adopt rule compares a `HEAD` ETag with `singlePutEtag` (`core/formats.ts`, the quoted MD5 of the bytes). Pin on the dev bucket that a single `PutObject` ETag equals `singlePutEtag` of the same bytes, and run the 2 crash cases of `ingestion/tests/scope-run-batches.test.ts` ("recovery after a crash") against real S3 through `runScope`.
