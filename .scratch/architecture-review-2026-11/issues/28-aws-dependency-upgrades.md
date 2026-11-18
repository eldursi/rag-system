# 28 — Upgrade aws-cdk-lib and AWS SDK

Status: ready-for-agent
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
