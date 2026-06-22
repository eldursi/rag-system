# Deployment and Rollback

**Status:** Internal · **Owner:** Platform Team

## Environments
`dev`, `staging`, `prod`.

## Rollback procedure
The standard rollback procedure covers **staging and prod** (not dev). To roll back, redeploy
the previous tagged release via CI. Rollback must complete within a **15-minute RTO**.

## Approvals
Deploys to **prod require manual approval** in the CI pipeline. Dev deploys are automatic.
