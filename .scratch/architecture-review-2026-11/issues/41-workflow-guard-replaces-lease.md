# 41 — Replace the source lease (dropped)

Status: wontfix
Blocked by: none
Plan row: R26 (simplify)
Spec: ../spec.md

## What to build
Dropped after Codex review: a workflow guard based on `ListExecutions` cannot give mutual exclusion, because AWS documents that call as eventually consistent and best effort (https://docs.aws.amazon.com/step-functions/latest/apireference/API_ListExecutions.html), and reserved concurrency serializes only single exporter invocations, not the whole workflow or its ingestion jobs. The existing DynamoDB lease stays; it is tested and live-proven. It moves into the shared engine with ticket 27.

## Done when
- [ ] Nothing to build.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
None.

## Comments
