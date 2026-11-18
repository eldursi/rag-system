# 38 — Delete attachment extraction

Status: ready-for-agent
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
