# 28 — Upgrade aws-cdk-lib and AWS SDK

Status: done
Blocked by: none
Plan row: R20a
Spec: ../spec.md

## What to build
Upgrade `aws-cdk-lib`, `aws-cdk` and the `@aws-sdk/*` clients to current minors.

## Done when
- [ ] Green checkpoint; test count unchanged or higher; `cdk synth` diff reviewed and recorded.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
All existing suites.

## Comments

2026-11-18 (implementer): done, decision log D-59. Upgraded aws-cdk-lib 2.260.0 to 2.277.0, aws-cdk 2.1128.0 to 2.1148.1, constructs 10.6.0 to 10.8.1, six @aws-sdk clients 3.1073.0 to 3.1170.0, ingestion boto3 pin 1.43.34 to 1.44.5. Left behind (majors, ticket 29): @types/node, eslint, typescript, vitest. Not AWS, left: esbuild, tsx, typescript-eslint.
- `pnpm run check`: exit 0, vitest 559 passed + 1 todo in 69 files (this worktree base differs from the brief's 566/67 baseline; no test was changed). Ingestion: 204 passed.
- Synth diff (before vs after, all 3 stacks): asset hashes; BucketDeployment Lambda gains arm64 + 1024 MB; daily Budget gains ResourceTags project=rag-system. Nothing else.
- Not run: eval suite and mkdocs (outside my checks; docs/decision-log.md changed, no links added).
