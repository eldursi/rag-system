# 78 — Branch preview stacks: a named stack copy per branch in dev

Status: needs-info: owner (review the design before build; owner 2026-11-26: "New ticket")
Blocked by: none
Plan row: ticket 56 M8 (b), owner decision 2026-11-26
Spec: ../spec.md

## What to build
Owner, 2026-11-26: "For branches, the naming of the stack should include the branch name or maybe a hash."
A non-protected branch deploys its own copy of the stacks in the dev account, named with a short branch
slug or a hash. Only the protected branch deploys production. The production deploy jobs refuse a
non-protected ref (`$CI_COMMIT_REF_PROTECTED == "true"`, D-87).

## Open design points
- Every named resource needs the suffix, not only the stack name. The KB name is fixed today; a second
  copy fails with a 409 (D-22). List all explicitly named resources first.
- Account-wide singletons (budget, cost tag, ops topic) must stay single or be shared.
- Clean-up: a branch stack must be deleted when its branch merges or is deleted.
- Cost: each copy has its own vector index, KB and alarms.
- The remote is GitHub today and runs no pipeline; this runs in the deployer's GitLab CI.

## Done when
- [ ] Owner approves the design.
- [ ] A synth test shows 2 suffixes produce 2 stacks with no shared physical name.
- [ ] Production deploy jobs refuse a non-protected ref (test).
- [ ] `DEPLOYER.md` and `docs/ci-pipeline.md` describe the preview flow and its clean-up.

## Comments
