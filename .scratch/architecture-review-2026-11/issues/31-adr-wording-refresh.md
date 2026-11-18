# 31 — ADRs: amend 0006, 0010, 0016 and reword 0004, 0012, 0014

Status: ready-for-agent
Blocked by: 11, 17
Plan row: R24b
Spec: ../spec.md

## What to build
Amend ADR-0006 (obsolete prices and caveats), ADR-0010 (premise was "who can reach /query"; the API is now public), ADR-0016 (stale status; allowlist and dual-KB sync no longer target); reword the stale agentic framing in 0004 and 0014 and the Confluence line in 0012.

## Done when
- [ ] Each ADR updated; `mkdocs build --strict` green.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Docs build.

## Comments
