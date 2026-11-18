# 30 — ADRs: refresh AWS facts (0011, 0015, 0017)

Status: done
Blocked by: none
Plan row: R24a
Spec: ../spec.md

## What to build
Amend ADR-0011 (CloudFormation now has Knowledge Base type MANAGED), ADR-0015 (hybrid works on RDS, OpenSearch Serverless and MongoDB; 12 connectors), ADR-0017 (Sonnet 4.5 Legacy; Managed Knowledge Base now has native CloudFormation, hybrid and a reranker, and the AWS docs now recommend it; the owner reconfirmed S3 Vectors for cost on 2026-11-18, recorded as a known trade-off).

## Done when
- [ ] Each amendment cites its AWS source and date.
- [ ] `mkdocs build --strict` green.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Docs build.

## Notes
Evidence: the plan doc and the artifact's Review & plan tab.

## Comments

- 2026-11-18 (D-52): amended ADR-0011, 0015, 0017 with dated paragraphs citing AWS sources, plus D-52 in the decision log. Docs-only: `mkdocs build --strict` exit 0 (no warnings). `npm run check` and both Python suites not run (docs-only, per the brief). ADR-0009 status untouched. The ticket text "R14 measures..." line in ADR-0017 comes from plan OD7.
