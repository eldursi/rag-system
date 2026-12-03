# 13 - Cleanup by prefix

Status: ready-for-agent
Blocked by: 02, 04, 07
Spec: ../spec.md (section 2.9; RD-7; DR-9, DR-12)

## What to build
A new `core/cleanup-by-prefix.ts` and a reshaped `handlers/cleanup-removed-content.ts`. The old `core/cleanup-removed-content.ts` stays until ticket 17.
- Pure over ports `StateStore` (`listScopes`, `read`, conditional `write`, conditional `delete`) and `CorpusStore` (`listPrefix`, `deleteMany`, tickets 04 and 07's lease helper).
- Per call: removed scopes are the state scopes not in the allowlist. Refuse with `CleanupUnsafe` if a removed scope and a configured scope overlap (either is a `/`-prefix of the other).
- For each removed scope (DR-12): read the state file. A live lease of anyone but this import owner defers the scope (skip, count in `deferred`). A lease `cleanup:<import owner>` or none: take or renew the lease with a conditional state write; the lease invocation is `cleanup:<import owner>`, so the next cleanup call of the same import resumes it. Then delete the objects under `<source>/<scope>/` in batches of 1,000 with a time check between batches. On a time stop the lease stays and the call returns `more`. When the prefix is empty, delete the state file with `If-Match`; a 412 defers the scope.
- Return `{status: "done" | "more", deferred}`. `more` only when a non-deferred scope has unfinished work. No `unrepaired`.
- Never run with an empty or malformed allowlist (RQ-2).
- The handler keeps its owner check (`assertOwner`: owner, expiry, draining) before any delete. Margin 60 s, as now.
- `parseAllowlist` rejects a path that is a `/`-prefix of another (`a/b`, `a/b/c`) with `ConfigError` (DR-9). One home: `core/config.ts`. If ticket 12 landed it, reuse it.

Failing tests first (RQ-2, RQ-40, RQ-41, RQ-109):
- a scope removed from the allowlist loses its objects and then its state file; a configured scope is never touched;
- **allowlist removal while an import call is still live (K15):** the state file holds a live lease. Cleanup deletes nothing, reports `deferred: 1`, and the scope is cleaned by a later call after the lease expires. A late importer call that arrives after cleanup took the lease fails with `ScopeOwned` and writes nothing;
- cleanup that takes the lease, then a late importer state write with the old ETag is refused;
- **a removal that needs more than 1 call, continued at once:** a time stop after batch 1 returns `more` and keeps the lease `cleanup:<owner>`; the very next call of the same import owner resumes it (is not deferred), deletes the rest, deletes the state file and returns `done` with `deferred: 0`; a call of another owner during the pause is deferred or refused;
- **a deferred scope:** a live lease of another invocation gives `{status: "done", deferred: 1}` (not `more`) and deletes nothing; the other removed scopes are still cleaned;
- the state file is deleted last: a crash after the objects go leaves the state file (with cleanup's lease, expired later), and the next call finishes;
- overlapping removed and configured scopes: `CleanupUnsafe`, nothing deleted;
- an empty allowlist stops before any list; a state file name that does not decode is ignored and logged, never deleted;
- the 2 sources never see each other's prefixes; the cleanup knows no cursor shape (`cursorFields` is not imported).

## Done when
- [ ] The failing tests exist, failed for the right reason, and pass.
- [ ] Hand mutation checks: drop the overlap guard; drop the live-lease deferral; delete the state file first. Each makes a test fail.
- [ ] Live check on the dev bucket under `live-test/` (opt-in): a 2,500-object prefix is deleted in 3 batches. Counts in Comments.
- [ ] Coverage at least 90 % lines and branches.
- [ ] Green checkpoint with test counts.

## Test seam
Fake `StateStore` and `CorpusStore` with listing and batch delete. Fake lock.

## Comments

- From ticket 07 (2026-12-03): reuse `openScope` with `deps.invocation = cleanup:<owner>`; add `delete` to `StateStorePort`.
