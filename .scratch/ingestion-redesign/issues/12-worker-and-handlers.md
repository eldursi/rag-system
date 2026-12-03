# 12 - Worker and handlers

Status: ready-for-agent
Blocked by: 08, 10, 11
Spec: ../spec.md (sections 2.3, 2.11; RD-6; RQ-105)

## What to build
Wire the pieces. No new rules. This ticket switches the importer handlers from the old path to the new one.
- New `core/scope-worker.ts`: check the event, `assertOwner` (lock owner, expiry, draining; `LockLost`), call the scope run, map its result to `WorkerResult` (`more`, `retry`, `complete`, `failed`). It holds `TIME_MARGIN_MS` (120 s), `CHECKPOINT_EVERY` (25), `CLAIM_MARGIN_MS` (60 s) and `LambdaCall` (1 home). The old `import-worker.ts` re-exports them until ticket 17; update `tests/import-step-time.test.ts` and the other readers to import from the new file.
- `handlers/gitlab-import.ts`, `confluence-import.ts`, `run-import.ts`: build the clients, the new adapter, the stores and the lock; per-worker pacing at rate / concurrency; read the allowlist at cold start (`parseAllowlist` with the overlap check, DR-9). Only handlers read `process.env`.
- The `parseAllowlist` overlap check lives in `core/config.ts`. If ticket 13 landed it, reuse it; else this ticket adds it. Say so in Comments.
- The handlers are still the 6 `NodejsFunction` entries. `ListingUnavailable` and `DocumentReadFailed` keep their `failed` contract in `contracts/sync-protocol.contract.json`.
- List in Comments every old piece that no code uses after this switch (old `import-worker.ts`, old adapters, old engine, claim, checkpoint store). Ticket 17 deletes them. Old tests that pin only these pieces and now fail may be deleted here, listed in Comments.

Failing tests first (RQ-1, RQ-2, RQ-3, RQ-10, RQ-11, RQ-12, RQ-37, RQ-38, RQ-39, RQ-66, RQ-67, RQ-102, RQ-105, RQ-113): a missing, empty or malformed allowlist fails at cold start; a scope outside the allowlist is `ImportRequestInvalid`; a draining lock stops the call before any write; the result mapping for each of the 4 statuses; `RAG_INGEST_SCOPE_DONE` carries `calls`, `http429`, `rateRemaining`, `stateBytes`; pacing is rate / concurrency; secrets are read at start and never logged; source base URLs must be `https` with no credentials; the importer asks for read scopes only.
- **RQ-105 (no document text in operational logs):** run a full call through the handler with fake sources whose documents hold a sentinel string, including a failing read, a held-back document and a thrown `CorpusWriteRefused`. Capture every `console` line and every error message. The sentinel (and the secret values) appear nowhere. This is the owner test for RQ-105.

## Done when
- [ ] The failing tests exist, failed for the right reason, and pass.
- [ ] A 3-project, 2-run end-to-end test through the handler entry points with fake clients: run 1 writes, run 2 writes 0 objects.
- [ ] `tests/lambda-handler-targets.test.ts` and the handler wiring tests pass.
- [ ] No `process.env` read outside `ingestion/handlers/**` (architecture test).
- [ ] Coverage of the handlers at least 90 % lines and branches.
- [ ] The Comments list the old pieces now unused.
- [ ] Green checkpoint with test counts.

## Test seam
Handler `run` functions with injected clients. Fake `fetch`, fake stores, fake lock.

## Comments

- From ticket 07 (2026-12-03): fill `ScopeRunDeps` (scope-run.ts); map `""` from `lastSnapshot` to `null`.
- From ticket 13 (2026-12-03): the `parseAllowlist` overlap check (DR-9) is in `core/config.ts`; reuse it. `scope-run.ts` exports `LeaseDeps` (the subset of `ScopeRunDeps` that `openScope` and `takeLease` need).
- From ticket 08 (2026-12-03): call `runScope` (scope-run.ts) with `RunScopeDeps` (`ScopeRunDeps` plus `corpus`, a `CorpusStore`). `runScope` already writes the 1 `RAG_INGEST_SCOPE_DONE` line per call (`source`, `projectOrSpace`, the result fields, `stateBytes`); do not log a second one. To add `calls`, `http429` and `rateRemaining`, extend `done()` in scope-run.ts. Map `CorpusWriteRefused` and `ScopeOwned` to the child result `unsafe`; `LockLost` stays an error. The handler-level RQ-105 sentinel test is still yours; the engine-level one is in `scope-run-batches.test.ts`.
- From ticket 09 (2026-12-03): a state write of a 10,000-document scope (3.4 MB) takes 0.5 to 1 s, and a batch of 25 documents writes the state at least twice, so a batch costs 1 to 2 s of state I/O plus the corpus puts (30 new documents, 2 batches, 6 state writes: 7 to 9 s in all). Set the time margin of `shouldStop` (D-267 stays, LD-6) with that in mind; the check comes before each source request, not before a state write. Keep `stateBytes` in the log line (already there). A call that ends on `ScopeOwned` after a lost state-write response leaves its lease in the state file until `expiresAt`; the retry of the same event inside the lease gets `ScopeOwned` again (live-tested). Map it to `unsafe` as ticket 08 says.
- From ticket 10 (2026-12-03): build 1 `GitLabScopeAdapter(client, project)` per call: `read` gets no scope. The client `GitLabHttpSource` now has `commitDate` and no body cap. `ListOutcome` `wait` may carry `saved: null`; `runScope` already handles it. A resumed `fetching` call makes 2 extra requests (the head, for the citation address) on its first read.
- From ticket 11 (2026-12-03): build 1 `ConfluenceScopeAdapter(client, space)` per call, with a client that has `findDeprecatedLabel` and `labelPagesPage` (type `ConfluenceScopeSource`). With 2 labels named `deprecated`, the client picks the global one.
- From the lead (2026-12-03, after tickets 10/11): plan rule 9 re-reads an inventory ref of an `unread-3-runs` key in every call of the same import, not once per import (RD-14). The failure counts once per import, so only extra reads result. If the worker wiring makes this cheap to fix in `plan.ts` (skip when the record's run id equals this import owner), fix it with a test; otherwise record it in Comments and leave it.
