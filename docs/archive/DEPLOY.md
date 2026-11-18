> **Archived 2026-11-18 (D-117).** Historical record; it describes the deploy reference as it was on 2026-11-18 at commit 03bb0f5, when it lived at the repo root as `DEPLOY.md` (symlinked as `docs/DEPLOY.md`). Its still-true content moved to `docs/deploy-dev-from-a-laptop.md` ("Reference"). Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Deploying the RAG system (`cdk deploy`)

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page is the reference for every CDK context flag and the deploy commands. It is not a deploy procedure for the company account.

<!-- EDITORS: this file is symlinked into the docs site as docs/DEPLOY.md, so every relative link
     here resolves from docs/, NOT from the repo root. `deploy-to-a-new-aws-account.md` is therefore
     correct and `docs/deploy-to-a-new-aws-account.md` is NOT: prefixing it fails `mkdocs build
     --strict`, which CI runs as the `documentation` job (verified 2026-09-27 by making the change and
     watching it fail). The cost is that those links do not resolve when this file is read at the repo
     root, e.g. on GitHub. That is a known consequence of the symlink, not a bug to fix - the
     published site is the surface CI enforces. -->

> **Deploying to the company account?** Start with `DEPLOYER.md` (repo root).
> **A dev account from a laptop:** [deploy-to-a-new-aws-account.md](deploy-to-a-new-aws-account.md) (repo path:
> `docs/deploy-to-a-new-aws-account.md`): one command per step, a "Worked when" check for each, and the
> human-only steps marked.
>
> **Human-operated deployment guide:** [manual-cdk-deployment.md](../manual-cdk-deployment.md) (repo
> path: `docs/manual-cdk-deployment.md`) separates the safe local development path from the
> protected production path, includes a copyable checklist, and records the principal-engineer
> review. It holds the launch gate and the stop conditions.

`infra/` synthesizes **two** stacks by default (`cdk list`). One more stack is opt-in by a context flag:
the docs site `RagDocsStack` (`--context docsStack=true`, D-51). The old single `RagStack` was deleted
on 2026-11-18 (D-109).

| Stack | Role | Status |
|---|---|---|
| **`RagIngestionStack`** | S3 Vectors engine - corpus bucket, GitLab/Confluence text export, exact-lookup table, the S3 Vectors KB, the Standard Step Functions sync, shared `OpsAlerts` SNS. Attachment capture and BDA extraction were deleted (D-71). | **Deployed in the dev account.** First proved on 2026-07-28; last redeployed and proved on 2026-11-18 ([live proof](../live-proof-2026-11-18.md)). |
| **`RagRetrievalStack`** | S3 Vectors engine - `/query` REST (public in mode `none`, ADR-0019), cost guard, `AnswerPolicy` (the one grounding check, D-49), audit, query console (dev only, ticket 20). One-way dependency on `RagIngestionStack`. | **Deployed in the dev account**, same dates: a grounded question gets a cited answer and an out-of-corpus question is refused. The dev default model is Claude Haiku 4.5; Sonnet 4.5 is Legacy and refused; `modelArn` is configuration (D-45, D-52). |

> **The target you deploy is the S3 Vectors engine = `RagIngestionStack` + `RagRetrievalStack`** (ADR-0017).
> Because there are 2 stacks,
> a **bare `cdk deploy` does not work**. Name both stacks: `RagIngestionStack RagRetrievalStack`. Do not use `--all`.

---

## Production deployment (GitLab CI only)

The production runbook is `deployment/production.json` plus the `deploy:review` and
`deploy:production` commands. It targets **only** `RagIngestionStack` and
`RagRetrievalStack`, requires `env=prod` (RETAIN plus termination protection), asserts the live
STS account before CDK, and makes a deploy consume a GitLab review artifact for the identical
revision and byte-identical configuration. It does not run from a laptop.

The checked-in configuration is intentionally a non-secret placeholder until the destination
account, approved source scope, model profile, and real GitLab URL are known. `validate`
checks its schema; `review` and `deploy` reject that placeholder before an AWS or CDK action. The
repository's `deployment/README.md` records the exact replacement and GitLab CI procedure.
No production deployment, bootstrap, source sync, or re-index is implied by these files.

---

## Prerequisites that `cdk deploy` CANNOT create
Account-level or credential steps - not CloudFormation resources - done once **before** deploy (the
GitLab/Confluence tokens are populated **after**, into the secrets CDK creates):

1. **AWS credentials** for the target account, region **eu-west-1** (invariant #1):
   ```bash
   aws configure          # or: aws sso login
   export AWS_REGION=eu-west-1
   export AWS_DEFAULT_REGION=eu-west-1
   aws sts get-caller-identity      # confirm you are in the RIGHT account
   ```
   The deploying principal needs broad create rights (CloudFormation, IAM, S3, Bedrock, DynamoDB,
   Lambda, API Gateway, Step Functions, Secrets Manager, SNS, Budgets). For **dev**, an admin role is
   simplest; a least-privilege deploy policy is a pre-launch item, not a today item.

2. **Bootstrap the environment** (one-time per account+region):
   ```bash
   pnpm install --frozen-lockfile
   pnpm exec cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1
   ```

3. **Activate the `project` cost-allocation tag after the first deploy** (`DEPLOYER.md` section 4,
   step 10). Activation is not retroactive and can take up to 24 h. Console → **Billing and Cost Management → Cost
   allocation tags → User-defined cost allocation tags** → select **`project`** → **Activate**.
   (The key only appears in that list after at least one tagged resource exists, so on a brand-new
   account: deploy once, then come back and activate.)
   > **Why this is a deploy step and not an optimisation.** `buildApp()` stamps
   > `project=rag-system` on every resource (`infra/app.ts`), and both budgets filter on
   > `user:project$rag-system` (`COST_TAG_FILTER`, `infra/config.ts`). The monthly budget trips the
   > kill-switch; the daily budget only alerts (D-84). The filter means **`project-agent`,
   > which shares this AWS account (D-21), cannot trip our kill-switch with its own spend**
   > (ADR-0018). Until the tag is **activated**, that filter matches **no spend at all**: the monthly budget
   > never reaches 100 %, the circuit breaker never runs, and **the money backstop is silently
   > inert** — no alarm, no error, just no protection. Activation applies only to usage recorded
   > *after* it is switched on. **Verify** with a tag-scoped Cost Explorer query (filter
   > Tag `project = rag-system`) before relying on the breaker.

4. **Enable Bedrock model access and the Anthropic use case** (an account toggle the API and CDK
   cannot set). A human does this in the console: **Bedrock → Model catalog**, region **eu-west-1**,
   for the Claude model you set as `MODEL_PROFILE_ID` (default **Claude Haiku 4.5**, D-45) and **Amazon Titan Text Embeddings V2**. The new-account guide
   ([deploy-to-a-new-aws-account.md](deploy-to-a-new-aws-account.md), Steps 6 and 7) has the check
   commands. `modelArn` stays the source `eu.` profile; CDK creates the tagged application inference
   profile (D-107).
   > The S3 Vectors engine needs this access: without Titan V2 and a Claude model, KB creation and
   > `RetrieveAndGenerate` fail.

5. **Preflight.** `./scripts/deploy-dev.sh --preflight` is read-only and checks the account, region,
   bootstrap, models, use case and alert email. It needs `expectedAccountId` and `opsAlertEmail`
   (`--context` or `EXPECTED_ACCOUNT_ID` / `OPS_ALERT_EMAIL`); `--deploy` runs it first.

6. **GitLab / Confluence tokens** - put into the secrets CDK creates, *after* deploy (see below).
   A dev deploy can be done without them, but it will not answer questions. A fresh dev deploy
   answers only after 1 configured source has a real token and 1 completed sync (D-72). See the
   dev-deploy warning below.

---

## Deploy - the S3 Vectors engine, dev (infrastructure only; `/query` will not answer)
`RagRetrievalStack` depends on `RagIngestionStack`, so deploy them together (CDK orders them).

> ⚠️ **A dev deploy with no source configured cannot answer questions, and that is the fail-closed
> design working.** With no `gitlabProjects`/`confluenceSpaces`, `freshnessSources` is empty, so the
> query Lambda gets `FRESHNESS_REQUIRED_SOURCES=''` and refuses to start (`compose.ts`, D-35) -
> every `/query` returns **502**. Configure a source and the Lambda starts, but the seeded corpus
> switches off (seeding is gated on `allowedProjects.length === 0`) and, with no sync run, there is
> no watermark - so the answer carries `index.stale: true` (D-75) and, with nothing indexed, every question is refused.
> Seeding requires no projects; serving requires at least one. **A fresh dev deploy answers only
> after 1 configured source has a real token and 1 completed sync (D-72).**
> `docs/deploy-to-a-new-aws-account.md` is the step-by-step version of this.

> ⚠️ **`RagRetrievalStack` needs `--context modelArn=…` on EVERY deploy.** The default is
> intentionally safe but self-breaking: omit `modelArn` and the query Lambda 502s at cold start
> (`missing required env var: MODEL_ARN`). A redeploy that drops the flag takes the live API down.

**Recommended (removes the footgun above):** use the helper - it reads the model ARN *live* from
Bedrock (never typed), then diffs (default) or deploys:
```bash
export AWS_PROFILE=<your-sso-profile>            # or: eval "$(aws configure export-credentials --profile <p> --format env)"
./scripts/deploy-dev.sh                          # cdk diff only (safe default)
./scripts/deploy-dev.sh --deploy                 # actually deploy both stacks
# Override auto-detection when needed:
MODEL_ARN=<arn> ./scripts/deploy-dev.sh --deploy                  # pin a specific profile
```

**Manual (equivalent):** always diff first, with the SAME context flags you will deploy with:
```bash
pnpm exec cdk diff RagIngestionStack RagRetrievalStack \
  --context modelArn=<eu.-inference-profile-ARN-from-prereq-4>

pnpm exec cdk deploy RagIngestionStack RagRetrievalStack --require-approval any-change \
  --context modelArn=<eu.-inference-profile-ARN-from-prereq-4>
```
- A dev deploy seeds `sample-corpus/` into the bucket and leaves the twice-daily sync (03:00/15:00
  UTC) **OFF** (no exporters configured), so nothing fails on a timer.
- This deploy was the open launch gate (ADR-0017) and it **passed on 2026-07-28**: the live S3 Vectors KB
  create/update/delete lifecycle, the profile ARN, and the sidecar-vs-metadata-cap evidence are recorded in
  `docs/archive/STEP0_CONSOLE_GATE.md`. **The binding cap is 1 KB custom metadata / 35 keys**, per the
  2026-09-24 amendment to D-25: 2 KB filterable / 50 keys is the *raw S3 Vectors service* limit,
  while a Bedrock Knowledge Base **on** S3 Vectors - which is what this is - binds tighter, and an
  over-limit sidecar fails the ingestion job. This line previously carried the looser figure and
  called 1 KB/35 "wrong", which errs in the dangerous direction: it claims headroom we do not have. The destination-account experimental trial is a separate
  workstream with open slices - see `docs/decision-log.md` and the archived
  `docs/archive/plans/final-improvements-plan.md`.

## Deploy - the S3 Vectors engine, with real GitLab / Confluence ingestion
```bash
# 1) deploy so the token secrets exist (Step Functions sync turns ON once any exporter is configured)
pnpm exec cdk deploy RagIngestionStack RagRetrievalStack --require-approval any-change \
  --context modelArn=<ARN> \
  --context gitlabProjects=group/repo-a,group/repo-b \
  --context confluenceSpaces=ENG,OPS

# 2) put the real read_api token into the GitLab secret (find its ARN in the console or list-secrets)
# Read it silently into a umask-077 file: a token passed as an argument lands in shell
# history and shows in `ps`. See docs/17_secrets_and_tokens.md.
umask 077
read -rs -p 'GitLab token (input hidden): ' TOKEN && echo
printf '{"token":"%s"}' "$TOKEN" > gl.json && unset TOKEN
aws secretsmanager put-secret-value --region eu-west-1 \
  --secret-id <RagIngestionStack GitlabToken secret ARN> --secret-string file://gl.json
rm -P gl.json

# 3) (if using Confluence) put the Cloud creds into the Confluence secret
read -rs -p 'Confluence API token (input hidden): ' TOKEN && echo
printf '{"email":"you@co.com","token":"%s"}' "$TOKEN" > cf.json && unset TOKEN
aws secretsmanager put-secret-value --region eu-west-1 \
  --secret-id <RagIngestionStack ConfluenceToken secret ARN> --secret-string file://cf.json
rm -P cf.json
```
- With `gitlabProjects` and/or `confluenceSpaces` set, the **Standard Step Functions sync** becomes the one
  sync owner (export → `StartIngestionJob` → poll → ops SNS on failure) and the sample-corpus seed turns OFF.

## Publish the docs site (S3 + CloudFront)
One optional static-hosting stack, `RagDocsStack`, is added to the app **only by an explicit context flag** (`docsStack=true`; D-51), never by a build folder existing, so a
plain `cdk synth`/CI run is unaffected. Build the site first, then deploy:
```bash
# Docs site (project-agent-style): build the MkDocs site, then deploy it
mkdocs build                       # -> site/
pnpm exec cdk deploy RagDocsStack --context docsStack=true --require-approval never   # -> CloudFront URL (stack output)
```
- It serves from a **private S3 bucket via CloudFront Origin Access Control** (no public bucket).
- There is **no hosted chat app**: the CloudFront chat stack (`RagWebStack`) and `deploy-web.sh` were
  removed (ticket 20, D-51). The standalone Vite app is a local dev harness only:
  `cd frontend && VITE_RAG_API_BASE_URL="https://<api-id>.execute-api.eu-west-1.amazonaws.com/prod" pnpm --filter standalone run dev`.
  The API is public (ADR-0019); to call it from a browser on another origin, add that origin to `allowedOrigins`.

## Verify a deploy (smoke test)
After any `RagRetrievalStack` deploy, run the smoke test - it asserts the live
contract (grounded cited answer, honest refusal, idempotency-key rejection) and exits non-zero on failure:
```bash
RAG_BASE_URL="https://<api-id>.execute-api.eu-west-1.amazonaws.com/prod/" pnpm run smoke
```
The `RAG_BASE_URL` is the `RagRetrievalStack.QueryApiEndpoint` stack output. Requires the grounded question to be
answerable from the current corpus (the default targets the sample corpus' incident-response runbook) - **so on a
real deployment, override it**, because the sample corpus is dev-only by construction and is never present in prod:
```bash
RAG_BASE_URL="…/prod/" \
  RAG_SMOKE_GROUNDED_Q="<a question your indexed corpus answers>" \
  RAG_SMOKE_OUT_OF_CORPUS_Q="<a question it certainly does not>" pnpm run smoke
```
Left unset against a real corpus, three checks fail (200 / not-refused / citations) for a document that was never
indexed. The script now says so itself when the endpoint answers and refuses - *"the deploy works: the corpus most
likely cannot answer this question"* - rather than leaving it to look like a broken deployment.
- Optional: `--context gitlabBaseUrl=https://gitlab.your-company.com` (defaults to gitlab.com).

## Context flags
| Flag | Applies to | Default | Purpose |
|---|---|---|---|
| `allowedOrigins` | Retrieval | _(none)_ | CSV of exact cross-origin browser callers. Empty disables cross-origin access; the same-origin diagnostic console (dev only) and authenticated Backstage server-side proxy remain available. |
| `modelArn` | Retrieval | _(none)_ | **required** model ARN for `RetrieveAndGenerate`: an `eu.` inference profile (dev default Haiku 4.5), or a tagged application inference profile copied from one |
| `gitlabProjects` | Ingestion | _(none)_ | CSV of employee-readable repos to ingest (ADR-0010); empty = no ingestion |
| `confluenceSpaces` | Ingestion | _(none)_ | CSV of Confluence space keys to export; empty = no Confluence sync |
| `gitlabBaseUrl` | Ingestion | `https://gitlab.com` | self-managed GitLab base URL |
| `dailyCap` | Retrieval | `10` | day-one org-wide question cap per UTC day (every question counts, D-53); raise only after measured token cost and fairness review (ADR-0007) |
| `groundingThreshold` | Retrieval | adapter default | `AnswerPolicy` grounding threshold override. Range is **(0, 1]** — 0 is refused, because contextual grounding blocks what scores BELOW the threshold, so 0 blocks nothing while the guardrail still reports `BLOCK`/enabled. Default 0.7, provisional until calibration (ADR-0008). |
| `numberOfResults` / `suppressDeprecated` / `generationPromptTemplate` | Retrieval | adapter defaults | S3 Vectors runtime toggles (Codex Low escape hatches). **`generationPromptTemplate` is not an ordinary toggle: leave it `off`.** A custom generation template made *every* grounded query refuse on the first `RagRetrievalStack` deploy - `RetrieveAndGenerate` returned citations with empty `retrievedReferences`, and an answer without a resolvable citation is refused by design (D-23 in the decision log). The only validation is that the template contains `$search_results$`, which the broken one did, so nothing stops you repeating it. |
| `env=prod` | all | `dev` | RETAIN data/KB + termination protection (prod safety) |
| `docsStack` | app | `false` | Add the docs site `RagDocsStack` (D-51) to the synth |

This table lists the common flags only. The query Lambda's flags, with the variable each one sets, are
in `contracts/query-lambda-env.contract.json` (column `contextKey`, D-104).

## Workflow discipline (AGENTS.md)
- **Laptop → dev only.** Always `cdk diff` before deploy.
- **Prod → GitLab CI only**, with a manual-approval gate showing `cdk diff`. Never deploy prod from a laptop.
- Tear down dev with the 3 steps in [RUNBOOK.md](../RUNBOOK.md), "Teardown (dev)": delete the vector index first. Prod uses RETAIN.

## Cutover (ADR-0017)
The ~30-question side-by-side cutover spot check compared the old Managed KB engine with the S3 Vectors
engine. The old `RagStack` and `ManagedKbConstruct` were deleted on 2026-11-18 (D-109), so the S3 Vectors
engine (`RagIngestionStack` + `RagRetrievalStack`) is the only deployable engine. The owner chose it
(ADR-0017); a measured accuracy/cost bake-off did not decide it.

## What the first (legacy) deploy taught us (history, 2026-06-23)
The first deploy provisioned the Managed KB through `ManagedKbConstruct` with Lambda-backed custom
resources. That code is deleted (D-109). A future Managed KB uses native CloudFormation instead (see
ADR-0011, amendment). The first deploy gave these exact live shapes:
- ✅ **`CreateKnowledgeBase` (MANAGED)** - accepted as built (`type: MANAGED`,
  `embeddingModelType: MANAGED`, no storage config). KB reached **ACTIVE**.
- ✅ **Data source `connectorParameters`** - corrected to `{ type:'S3', version:'1',
  connectionConfiguration:{ bucketName, bucketOwnerAccountId }, filterConfiguration:{ inclusionPrefixes } }`
  (a bucket **name**, not ARN; prefixes under `filterConfiguration`). Data source now **AVAILABLE**.
- ✅ **Ingestion op** - it's **`StartIngestionJob`**. An ingestion job indexed 10/10 seed docs.
- ✅ **Metadata sidecar** - the connector wants the **typed** `metadataAttributes`
  (`{value:{type:'STRING',stringValue:…}}`); ingestion emits that.

The S3 Vectors history (first dev deploy, cutover) is recorded in `docs/decision-log.md` (history: `docs/archive/STEP0_CONSOLE_GATE.md`,
`docs/archive/10_next_phase_vertical_slices.md`).
