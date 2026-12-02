# 03 — 1 checkpoint per scope; explicit removed-scope cleanup

Status: ready-for-human
Blocked by: 02
Spec: ../spec.md (sections 2.4, 3.1, 3.2, 9.1, 9.5)

## What to build
Split the source state object into `ingestion-state/<source>/scopes/<url-encoded scope>.json`. Writes use
S3 `If-Match` / `If-None-Match`; a failed condition raises `CheckpointConflict`. Add the
`CleanupRemovedScopes` Lambda (1 per source, same code), run after the Map and before the request.

## Done when
- [ ] A crash between body and checkpoint is repaired by the next run (F2).
- [ ] 2 concurrent calls on 1 scope: 1 fails `CheckpointConflict`, no lost update (F3).
- [ ] A scope removed from the allowlist loses its documents, rows and checkpoint; approved scopes are
      untouched (F7). Cleanup failure makes the source `failed` (F8).
- [ ] New golden checkpoint bytes replace `checkpoint_golden.json`.
- [ ] Claim before the first write (spec 9.1): a live claim of another invocation → `busy`, no write; an
      expired claim → repair pass rewrites the `inFlight` pairs without the SHA gate.
- [ ] Interleaving tests: claim race, live claim, expired claim with a torn pair, conflict mid-step. After
      each, every stored pair matches the winning checkpoint.
- [ ] Cleanup is bounded (`cleanupBatch`), idempotent per delete, resumable from the smaller checkpoint, and
      loops `more`/`done` up to `maxCleanupRounds`; at the cap the source is `incomplete` (spec 9.5).
- [ ] Cleanup crash test: a crash after deletes and before its checkpoint write repeats at most 1 batch.
- [ ] Green checkpoint, test counts recorded.

## Test seam
`ingestion/tests` with an in-memory store that supports ETags.

## Comments
- 2026-12-02 (Claude): Code done: scope claims, repair of in-flight pairs and exact rows, cleanup takes over expired claims (spec 9.1.3, D-260). Not committed.
- 2026-12-02 (Claude): audited against Done when: `.claude/reports/2026-12-02-resumable-export-ticket-audit.md`. Live items remain for the owner.
