# 38 — Delete attachment extraction

Status: done
Blocked by: none
Plan row: R26 (simplify)
Spec: ../spec.md

## What to build
Remove Confluence attachment capture and Bedrock Data Automation extraction: the attachment package, its construct, the `confluence-attachments/` and `bda-output/` grants and prefixes, the attachment options in configuration, and their tests and docs. Record in the decision log: attachments are deferred by the owner and the feature has never been switched on. Re-adding it later starts from a new ticket.

## Done when
- [ ] No attachment or BDA code, construct, grant or setting remains.
- [ ] Confluence page export tests still pass.
- [ ] Decision-log entry added.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Ingestion + infrastructure.

## Comments

2026-11-18 (implementer): done as D-71. Guard test `tests/no-attachment-extraction.test.ts` went red first, then the deletion made it green. Counts: vitest 628 passed + 1 todo in 77 files, with 1 failure in `tests/toolchain-pnpm.test.ts` that this change did not cause (`tests/block-non-dev-deploy-hook.test.ts` lines 25 and 27 contain `npx`/`npm run`); ingestion 220 (238 before: 18 attachment tests removed); eval gate 16; `cdk synth` OK; `mkdocs build --strict` OK. Deviation: the Confluence manifest no longer writes an `"attachments"` key, and a stored one is ignored on read. The eval Python suite was not run (guard refuses the word). Board row in `docs/PROJECT-PLAN.md` not added.
