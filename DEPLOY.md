# Deploying the RAG system (`cdk deploy`)

Everything is one stack — **`RagStack`** — so a single `cdk deploy` creates the whole system: the
S3 corpus bucket, the Managed Knowledge Base + its S3 data source, the `/query` REST API + Guardrail,
the GitLab ingestion Lambda (+ nightly schedule + DLQ), the cost cap tables + Budgets circuit-breaker,
and (in dev) the seeded sample corpus.

> **Status:** pre-gate. The code is complete and `cdk synth` is clean, but it has **never been run
> against a live AWS account**. The one step most likely to fail on first deploy is the Managed KB
> custom resource — see "Known risk" below. This is the console gate (ADR-0011).

## Prerequisites that `cdk deploy` CANNOT create
These are account-level or credential steps — not CloudFormation resources, so they must be done once
**before** (or, for the token, after) deploy:

1. **AWS credentials** for the target account, region **eu-west-1** (invariant #1).
2. **Bootstrap the environment** (one-time per account+region):
   ```bash
   npm ci
   npx cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1
   ```
3. **Enable Bedrock model access** in the eu-west-1 console (Bedrock → Model access) for the
   Haiku-/Sonnet-class models. This is an account toggle the API/CDK can't set; without it the KB and
   agentic calls fail.
4. **(Only for real GitLab ingestion)** put the token into the secret CDK creates (see below). Not
   needed for a dev deploy — the seeded sample corpus gives the KB content.

## Deploy — dev (seeded sample corpus, no GitLab needed)
```bash
npm run deploy -- --context allowedCidrs=<YOUR_OFFICE_OR_VPN_CIDR>
```
- `allowedCidrs` is **required in practice**: it defaults to the closed placeholder `203.0.113.0/24`,
  so without it `/query` is reachable by nobody. Pass your office/VPN CIDR(s), comma-separated.
- A dev deploy seeds `sample-corpus/` into the bucket and leaves the nightly ingestion schedule OFF
  (no GitLab configured), so nothing fails on a timer.

## Deploy — with real GitLab ingestion
```bash
# 1) deploy so the GitLab token secret exists
npm run deploy -- --context allowedCidrs=<CIDR> --context gitlabProjects=group/repo-a,group/repo-b

# 2) put the real read_repository PAT into the secret CDK created (find the ARN/name in the console
#    or `aws secretsmanager list-secrets`)
aws secretsmanager put-secret-value --region eu-west-1 \
  --secret-id <GitlabToken secret ARN> --secret-string '{"token":"glpat-xxxxxxxx"}'
```
- With `gitlabProjects` set, the nightly schedule turns ON and the sample-corpus seed turns OFF.
- Optional: `--context gitlabBaseUrl=https://gitlab.your-company.com` (defaults to gitlab.com),
  `--context dailyCap=2000`.

## Context flags
| Flag | Default | Purpose |
|---|---|---|
| `allowedCidrs` | `203.0.113.0/24` (closed) | office/VPN CIDRs that may call `/query` (ADR-0009) |
| `gitlabProjects` | _(none)_ | CSV of employee-readable repos to ingest (ADR-0010); empty = no ingestion |
| `gitlabBaseUrl` | `https://gitlab.com` | self-managed GitLab base URL |
| `dailyCap` | `2000` | org-wide daily query-count cap (ADR-0007) |

## Workflow discipline (CLAUDE.md)
- **Laptop → dev only.** Always `npm run diff` before `npm run deploy`.
- **Prod → GitLab CI only**, with a manual-approval gate showing `cdk diff`. Never deploy prod from a laptop.
- Tear down dev with `npm run destroy` (the corpus bucket auto-empties in dev; prod uses RETAIN).

## Known risk on first deploy ([VERIFY], ADR-0011)
The Managed KB has **no native CloudFormation type**, so `ManagedKbConstruct` provisions it (and its
S3 data source) via a **Lambda-backed custom resource** that calls `CreateKnowledgeBase` /
`CreateDataSource`. Those request shapes are built against the **verified shipped SDK types**, but the
**live eu-west-1 API behaviour is unproven**. If the real API differs (e.g. the data-source
`connectorParameters` keys, or the ingestion op being `StartIngest` vs `StartIngestionJob`), the
custom resource will error and CloudFormation will roll the stack back. The first live deploy is
therefore also the console gate — capture the exact error/shape, adjust the handler, redeploy.

Everything else (S3, DynamoDB, API Gateway, Lambda, SQS, SNS, Budgets, Secrets, Guardrail) is
standard CloudFormation and deploys normally.
