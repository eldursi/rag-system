# 63 — Activate the `project` cost-allocation tag (owner or management account)

Status: ready-for-human
Blocked by: none
Plan row: AWS best-practices check 2026-11-18 (`docs/archive/aws-best-practices-2026-11-18.md`), section 4 item 1; rows COST01-BP01 and COST02-BP01
Spec: ../spec.md (Implementation Decisions, cost)

## What to build
A cost-allocation tag is a resource tag that AWS Billing can group and filter costs by. It works
only after someone activates it in the Billing console. Every stack resource carries
`project=rag-system`, and both budgets filter on `user:project$rag-system`
(`infra/config.ts` `COST_TAG_FILTER`). Live on 2026-11-18, `list-cost-allocation-tags` did not
list the `project` key, so both budgets read `ActualSpend: 0.0`. The monthly stop (the budget
that sets the kill switch) cannot fire until the tag is active.

1. Human step: in the account that pays the bill (the Organizations management account, or the
   account itself if it stands alone), open Billing, Cost allocation tags, User-defined, and
   activate `project`. AWS needs up to 24 hours to show it.
2. Code step, after the human step: make the preflight (`./scripts/deploy-dev.sh --preflight` and
   `pnpm run deploy:review`) fail, not warn, while the tag is inactive. Today it only warns
   (`docs/system/failure-modes.md` row C1).

Ticket 02 (verify that model spend appears under the tag) needs this ticket first.
Owner checklist row 4.2 names who activates it in the company account.

## Done when
- [x] `aws ce list-cost-allocation-tags --tag-keys project --region us-east-1` shows `Status: Active` in the dev account (recorded with the date): Active, `LastUpdatedDate` 2026-11-25T11:48:46Z, account <dev-account-id>.
- [ ] The same in the company account, or owner checklist row 4.2 names who does it.
- [x] The preflight fails while the tag is inactive, with a test; decision-log entry. Done 2026-11-25 (D-145): `deploy-dev.sh --preflight` FAILs when the tag is not Active and `RagIngestionStack` or `RagRetrievalStack` exists, and WARNs on a first deploy. Tests: `tests/deploy-preflight-cli.test.ts`.

## Comments
- 2026-11-18: filed from the best-practices check. The daily question cap still bounds spend until this is done.
- 2026-11-25: the owner activated `project` in dev (the account is its own Organization management account). Read back the same day: `Status: Active`. Remaining: the company account (row 4.2) and the code step (preflight fails while inactive), so the status moves to ready-for-agent.
- 2026-11-25: the code step is done (D-145). Every box is now ticked except the company-account row (owner checklist 4.2 names who activates it there). Gap: `pnpm run deploy:review` (`scripts/deploy-production.ts review`) has no cost-tag check at all, so it neither warns nor fails; the ticket text assumed it did. The preflight FAIL covers `deploy-dev.sh` only. Ticket kept open for the company-account row.
- 2026-11-25: the `deploy:review` gap is closed (D-146): `scripts/deploy-production.ts review` applies the D-145 rule before `cdk diff`. Tests: `tests/deploy-production.test.ts` (6 new, failed first). Only the human item remains (the company account, owner checklist row 4.2 names nobody yet), so the status moves to ready-for-human.
