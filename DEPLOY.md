# Deploying the RAG system (`cdk deploy`)

Everything is one stack — **`RagStack`** — so a single `cdk deploy` creates the whole system: the
S3 corpus bucket, the Managed Knowledge Base + its S3 data source, the `/query` REST API + Guardrail,
the GitLab ingestion Lambda (+ nightly schedule + DLQ), the cost cap tables + Budgets circuit-breaker,
and (in dev) the seeded sample corpus.

> **Status: DEPLOYED & verified live (2026-06-23, eu-west-1, acct 284455008985).** `cdk bootstrap`
> + `cdk deploy` created the full stack (`CREATE_COMPLETE`); the Managed KB reached ACTIVE, the S3
> data source AVAILABLE, an ingestion job indexed the seed corpus (10/10 docs), and a live
> `Retrieve` returned the right cited content. The three core `[VERIFY]` unknowns are now resolved
> with live evidence (see "What the first deploy taught us" below).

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

## What the first deploy taught us (the `[VERIFY]` items, now resolved live)
The current proof provisions the Managed KB through `ManagedKbConstruct` with Lambda-backed custom
resources. That path remains valid, but the old broad statement "no native CloudFormation support"
is now too coarse: current AWS docs expose managed data-source pieces and S3 Vectors storage, while
full native managed-KB create/update/delete coverage still needs target-account proof. The first
deploy validated the custom-resource path and gave us the exact live shapes:
- ✅ **`CreateKnowledgeBase` (MANAGED)** — accepted as built (`type: MANAGED`,
  `embeddingModelType: MANAGED`, no storage config). KB reached **ACTIVE**.
- ✅ **Data source `connectorParameters`** — the first attempt failed with *"Connector type is
  required in connector parameters"*; corrected to `{ type:'S3', version:'1',
  connectionConfiguration:{ bucketName, bucketOwnerAccountId }, filterConfiguration:{ inclusionPrefixes } }`
  (a bucket **name**, not ARN; prefixes under `filterConfiguration`). Data source now **AVAILABLE**.
- ✅ **Ingestion op** — it's **`StartIngestionJob`** (our code), not a distinct `StartIngest`. An
  ingestion job indexed 10/10 seed docs.
- ✅ **Metadata sidecar** — the connector wants the **typed** `metadataAttributes`
  (`{value:{type:'STRING',stringValue:…}}`); ingestion emits that.

Still genuinely pre-launch (not "done"): enable **Bedrock model access** (account toggle), set real
**office/VPN CIDRs** + the **GitLab token**, and run the **bake-off** (FM/accuracy/cost). Everything
else (S3, DynamoDB, API Gateway, Lambda, SQS, SNS, Budgets, Secrets, Guardrail) is standard
CloudFormation and deployed normally.

> **Tip:** run `npm run diff -- --context <same flags as deploy>` — a bare `npm run diff` compares
> the closed/no-GitLab/seeded default, which can mislead against a real-ingestion stack.
