# 37 — Delete the Jira live tier

Status: done
Blocked by: none
Plan row: R26 (simplify)
Spec: ../spec.md

## What to build
Remove the live Jira overlay: the Jira adapters and client, the live-data port and its fake, the router overlay and `liveDegraded` audit field, the `live/*` error kinds in `src/core/errors/errors.ts` and their copies in the handler and the frontend error type, the Jira env vars, and the docs that describe it. Exact identifiers declared in GitLab front matter keep resolving through the exact index. Record the removal in the decision log (it was deferred by the owner, never enabled by any deploy setting, and reading Jira through an unauthenticated API would bypass the employee-readable rule of ADR-0010).

## Done when
- [ ] No live-tier code remains: a grep test for `LiveDataPort`, `JiraLiveData`, `liveDegraded`, `live/` error kinds and `JIRA_` finds nothing (the `jira-key` identifier kind stays).
- [ ] Exact-identifier tests still pass.
- [ ] Decision-log entry and CONTEXT.md updated.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (router + handler tests).

## Comments

- 2026-11-18 (implementer): done as D-47. Deleted `src/adapters/jira/`, `LiveDataPort`, `FakeLiveData`, the router overlay, `liveDegraded`, the `live/*` error kinds (errors, handler, frontend type, contract), the `JIRA_*` compose wiring, and the Jira fitness assertion; added `tests/no-live-tier.test.ts`. Live docs updated (decision log, CONTEXT.md, docs/CONTEXT.md, 00, 01, 04, 13, 17, CLAUDE.md). Deviations: the declared `live` lane stays in `Tier`, the contract and `lane-reachability.test.ts` (ticket does not name it; it is unreachable already); `docs/system/*` requirement and diagram pages still describe the tier and are left for ticket 46. Counts: vitest 527 passed + 1 todo in 65 files.
