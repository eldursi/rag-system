# 37 — Delete the Jira live tier

Status: ready-for-agent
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
