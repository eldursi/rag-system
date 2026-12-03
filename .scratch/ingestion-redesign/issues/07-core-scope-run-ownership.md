# 07 - Scope run A: ownership and state writes

Status: ready-for-agent
Blocked by: 04, 06
Spec: ../spec.md (sections 2.3 steps 1 to 5 and 6 (pause, wait, failed listing), 2.8; DR-2, DR-8)

## What to build
The first part of `ingestion/core/scope-run.ts` (a new file): everything about who may write a scope and how the state file is read and written. Batches, corpus writes and recovery come in ticket 08.
Ports: `StateStore` (ticket 04), a `ScopeAdapter` (ticket 06), `assertOwner()`, a clock, `shouldStop()`, a logger.
- `openScope(...)`: read the state with its ETag; a live lease of another invocation throws `ScopeOwned`; a missing file is an empty state; a bad file is `StateCorruptError`.
- `takeLease(state)`: the lazy conditional state write of DR-2 with `expiresAt` = call start + remaining time + 60 s (whole seconds, `Z`). It also moves `inFlight` keys to `refetch` and logs `RAG_INGEST_RECOVERED` (DR-11). A lease past its `expiresAt` is taken over.
- `saveState(state)` and `releaseLease(state)`: every write is `If-Match` on the ETag of the previous write (`If-None-Match: *` for the first); a refusal (412 or 409) throws `ScopeOwned`; `stateBytes` is returned for the log.
- The fast path of spec 2.3 step 4 for an adapter that reports "nothing to do": return `complete` with 0 writes. The Confluence form lists first, then takes the lease and reuses the listing (no second listing).
- Listing outcomes: a pause saves the listing, clears the lease and returns `more`; `WaitRequired` saves it and returns `retry` with the seconds; `ListingUnavailable` records `unreadable`, clears the lease, logs `RAG_INGEST_PROJECT_STALE` and returns `failed`. A paused listing removes nothing.
- A `ScopeRunDeps` shape that a third, fake source can fill without importing any GitLab or Confluence file (the RQ-108 test is in ticket 08).

Failing tests first (RQ-56, RQ-57, RQ-70 importer side, RQ-75), with the fakes of ticket 04:
- unchanged scope: 1 state read, 0 writes;
- a live lease of another invocation: `ScopeOwned`; an expired lease is taken over; a call clears its own lease on every normal exit;
- **an old invocation that writes after a takeover:** call A reads the state, call B takes over (its lease write succeeds), then A's next state write fails with `ScopeOwned` and writes nothing else;
- **a lost state-write response:** the fake stores the write but throws a transient error to the caller; the call stops with `ScopeOwned`; a following call reads the stored file and carries on (no write is applied twice);
- a state write refused by a concurrent writer: `ScopeOwned`;
- `assertOwner` throwing `LockLost` stops the call before the lease write;
- a pause saves the listing and the next call resumes it (`more`); `WaitRequired(120)` returns `retry` with 120 and keeps the saved listing; `ListingUnavailable` keeps `docs`, `heldBack`, `cursor` and records `unreadable`;
- the lease write moves `inFlight` to `refetch` and logs `RAG_INGEST_RECOVERED`.

## Done when
- [ ] The failing tests exist, failed for the right reason, and pass.
- [ ] Hand mutation checks: (a) skip the lease expiry check; (b) write the state without `If-Match`; (c) skip `assertOwner`; (d) do not clear the lease on exit. Each fails a test. Record them in Comments.
- [ ] `scope-run.ts` imports no AWS SDK and reads no env.
- [ ] Coverage at least 90 % lines and branches.
- [ ] Green checkpoint with test counts.

## Test seam
Fake `StateStore` (ticket 04's fake S3), fake adapter, fake lock check, fixed clock.

## Comments
