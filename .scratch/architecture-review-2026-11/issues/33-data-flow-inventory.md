# 33 — Data-flow inventory

Status: needs-info
Blocked by: none
Plan row: R25
Spec: ../spec.md

## What to build
Document, for Query text, Answers, feedback comments, Citation snippets, source exports and model processing: EU location, retention, deletion SLA, access role and source-owner recertification cadence.

## Done when
- [ ] A table in the system docs covers every data class with all 5 fields.
- [ ] `mkdocs build --strict` green.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Docs build.

## Notes
Needs: retention periods, deletion SLAs, access roles and recertification cadence from the owner.

## Comments

- 2026-11-18: Wrote the draft `docs/system/data-flow-inventory.md` (nav: System Reference). It covers the 6
  named classes plus vectors, exact rows, sync state, audit records, cost items, model prompts, logs, DLQs and
  secrets, from `infra/` and `src/`. Status stays `needs-info`. 3 placeholders remain, each marked `OWNER:` in
  the doc: (1) deletion SLA, (2) access role for humans, (3) source-owner recertification period.
  Also open: `[VERIFY]` whether account-level Bedrock invocation logging is on. The reranker row depends on
  ticket 16 landing.
- 2026-11-30: Owner answers recorded (D-236). Deletion is by automatic expiry: audit records and operational
  logs 1 month, feedback 30 days, conversation turns 24 hours (TTL can lag). Only the Owner's AWS role reads the
  audit logs and holds `logs:Unmask`. Status stays `needs-info`. 2 `OWNER:` items are left: (1) the role that
  may read the feedback table and the corpus bucket; (2) the Content owner recertification period.
