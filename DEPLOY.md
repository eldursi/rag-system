# Deploying the RAG system (`cdk deploy`)

<!-- EDITORS: this file is symlinked into the docs site as docs/DEPLOY.md, so every relative link
     here resolves from docs/, NOT from the repo root. `deploy-to-a-new-aws-account.md` is therefore
     correct and `docs/deploy-to-a-new-aws-account.md` is NOT: prefixing it fails `mkdocs build
     --strict`, which CI runs as the `documentation` job (verified 2026-09-27 by making the change and
     watching it fail). The cost is that those links do not resolve when this file is read at the repo
     root, e.g. on GitHub. That is a known consequence of the symlink, not a bug to fix - the
     published site is the surface CI enforces. -->

> **Deploying to a new AWS account by hand, with no agent?** Start with
> [deploy-to-a-new-aws-account.md](deploy-to-a-new-aws-account.md) (repo path:
> `docs/deploy-to-a-new-aws-account.md`). It is the linear, plain-language walkthrough: one command
> per step, what a good result looks like, and what to do when it fails.
>
> **Human-operated deployment guide:** [manual-cdk-deployment.md](manual-cdk-deployment.md) (repo
> path: `docs/manual-cdk-deployment.md`) separates the safe local development path from the
> protected production path, includes a copyable checklist, and records the principal-engineer
> review. Read it before using CDK in a new AWS account.

`infra/` now synthesizes **three** stacks (`cdk list`):

| Stack | Role | Status |
|---|---|---|
| **`RagStack`** | Legacy single-stack Managed KB engine (ADR-0015 arm A). | **DEPLOYED & live-verified** (2026-06-23). Kept serving until cutover, then deleted (ADR-0017). |
| **`RagIngestionStack`** | S3 Vectors engine - corpus bucket, GitLab/Confluence text export, exact-lookup table, the S3 Vectors KB, the Standard Step Functions sync, shared `OpsAlerts` SNS. Attachment capture/BDA extraction is a later explicit opt-in. | **DEPLOYED & live-verified** (2026-07-28, dev acct 284455008985): KB ACTIVE, sample corpus indexed 10/10, `Retrieve` cited. |
| **`RagRetrievalStack`** | S3 Vectors engine - `/query` REST + IP allowlist, cost guard, Guardrail/`AnswerPolicy`, audit, query console. One-way dependency on `RagIngestionStack`. | **DEPLOYED & live-verified** (2026-07-28): `/query` grounded cited answer + honest refusal live (generation on Sonnet 4.5 until Haiku 4.5 access enabled). |

> **The target you deploy now is the S3 Vectors engine = `RagIngestionStack` + `RagRetrievalStack`** (ADR-0017).
> `RagStack` is the legacy path - it is already live and stays untouched until the ~30-question cutover
> spot check passes, then it (and `ManagedKbConstruct`) is deleted. Because there are multiple stacks,
> a **bare `cdk deploy` / `pnpm run deploy` no longer works** - you must name the stack(s) or pass `--all`.

---

## Production deployment (GitLab CI only)

The production runbook is `deployment/production.json` plus the `deploy:review` and
`deploy:production` commands. It targets **only** `RagIngestionStack` and
`RagRetrievalStack`, requires `env=prod` (RETAIN plus termination protection), asserts the live
STS account before CDK, and makes a deploy consume a GitLab review artifact for the identical
revision and byte-identical configuration. It does not run from a laptop.

The checked-in configuration is intentionally a non-secret placeholder until the destination
account, approved source scope, model profile, CIDRs, and real GitLab URL are known. `validate`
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

3. **Activate the `project` cost-allocation tag** (Billing console; **do this first — it is not
   retroactive and can take up to 24 h**) - Console → **Billing and Cost Management → Cost
   allocation tags → User-defined cost allocation tags** → select **`project`** → **Activate**.
   (The key only appears in that list after at least one tagged resource exists, so on a brand-new
   account: deploy once, then come back and activate.)
   > **Why this is a deploy step and not an optimisation.** `buildApp()` stamps
   > `project=rag-system` on every resource (`infra/app.ts`), and the daily `CfnBudget` filters on
   > `user:project$rag-system` (`COST_TAG_FILTER`, `infra/config.ts`) so that **`project-agent`,
   > which shares this AWS account (D-21), cannot trip our kill-switch with its own spend**
   > (ADR-0018). Until the tag is **activated**, that filter matches **no spend at all**: the budget
   > never reaches 100 %, the circuit breaker never runs, and **the money backstop is silently
   > inert** — no alarm, no error, just no protection. Activation applies only to usage recorded
   > *after* it is switched on. **Verify** with a tag-scoped Cost Explorer query (filter
   > Tag `project = rag-system`) before relying on the breaker.

4. **Enable Bedrock model access** (an account toggle the API/CDK can't set) -
   Console → **Bedrock → Model access → Manage model access**, in **eu-west-1**:
   - **Titan Text Embeddings V2** - the S3 Vectors classic `VECTOR` KB embeds chunks with it.
   - **A Haiku-class model via its `eu.` inference profile** - `RetrieveAndGenerate` generation.
   - *(Only if a `CUSTOM` FM variant is ever tested: also a Sonnet-class model.)*
   > The **legacy `RagStack` (MANAGED) needs no customer model access** (invariant/live-confirmed). The
   > **S3 Vectors engine DOES** - without Titan V2 + `eu.` Haiku enabled, KB creation and `RetrieveAndGenerate` fail.

5. **Read the exact `eu.` Haiku inference-profile ARN live** (never typed - working-agreement rule) and
   pass it to `RagRetrievalStack` as `--context modelArn=...`:
   ```bash
   aws bedrock list-inference-profiles --region eu-west-1 \
     --query "inferenceProfileSummaries[?contains(inferenceProfileId,'haiku')].[inferenceProfileId,inferenceProfileArn]" \
     --output table
   ```
   Without `modelArn`, `RagRetrievalStack` synths fine but the query Lambda **fails fast at cold start**
   (`missing required env var: MODEL_ARN`).

6. **GitLab / Confluence tokens** - put into the secrets CDK creates, *after* deploy (see below).
   A dev deploy can be done without them, but it will not answer questions: the seeded sample
   corpus lands in the bucket and is never indexed, and the freshness gate refuses to serve a
   source it has no watermark for. See the dev-deploy warning below.

---

## Deploy - the S3 Vectors engine, dev (infrastructure only; `/query` will not answer)
`RagRetrievalStack` depends on `RagIngestionStack`, so deploy them together (CDK orders them).

> ⚠️ **A dev deploy with no source configured cannot answer questions, and that is the fail-closed
> design working.** With no `gitlabProjects`/`confluenceSpaces`, `freshnessSources` is empty, so the
> query Lambda gets `FRESHNESS_REQUIRED_SOURCES=''` and refuses to start (`compose.ts`, D-35) -
> every `/query` returns **502**. Configure a source and the Lambda starts, but the seeded corpus
> switches off (seeding is gated on `allowedProjects.length === 0`) and, with no sync run, there is
> no watermark - so the freshness gate returns `stale-or-unknown` and refuses every question.
> Seeding requires no projects; serving requires at least one. **There is no flag combination that
> yields a dev `/query` which answers** - tracked as an open owner decision on the board.
> `docs/deploy-to-a-new-aws-account.md` is the step-by-step version of this.

> ⚠️ **`RagRetrievalStack` needs BOTH `--context modelArn=…` AND `--context allowedCidrs=…` on EVERY
> deploy.** Both defaults are intentionally safe but self-breaking: omit `modelArn` and the query
> Lambda 502s at cold start (`missing required env var: MODEL_ARN`); omit `allowedCidrs` and the
> allowlist resets to the closed placeholder `203.0.113.0/24` so `/query` 403s for everyone. A redeploy
> that drops either flag takes the live API down.

**Recommended (removes the footgun above):** use the helper - it reads the model ARN *live* from
Bedrock (never typed) and auto-detects your public IP, then diffs (default) or deploys:
```bash
export AWS_PROFILE=<your-sso-profile>            # or: eval "$(aws configure export-credentials --profile <p> --format env)"
./scripts/deploy-dev.sh                          # cdk diff only (safe default)
./scripts/deploy-dev.sh --deploy                 # actually deploy both stacks
# Override auto-detection when needed:
ALLOWED_CIDRS=<office/VPN CIDR> ./scripts/deploy-dev.sh --deploy   # stable range instead of your /32
MODEL_ARN=<arn> ./scripts/deploy-dev.sh --deploy                  # pin a specific profile
```

**Manual (equivalent):** always diff first, with the SAME context flags you will deploy with:
```bash
pnpm exec cdk diff RagIngestionStack RagRetrievalStack \
  --context allowedCidrs=<YOUR_OFFICE_OR_VPN_CIDR> \
  --context modelArn=<eu.-inference-profile-ARN-from-prereq-5>

pnpm exec cdk deploy RagIngestionStack RagRetrievalStack --require-approval any-change \
  --context allowedCidrs=<YOUR_OFFICE_OR_VPN_CIDR> \
  --context modelArn=<eu.-inference-profile-ARN-from-prereq-5>
```
- **`allowedCidrs` is required in practice**: it defaults to the closed placeholder `203.0.113.0/24`, so
  without it `/query` is reachable by nobody. Pass your office/VPN CIDR(s), comma-separated.
- A dev deploy seeds `sample-corpus/` into the bucket and leaves the twice-daily sync (03:00/15:00
  UTC) **OFF** (no exporters configured), so nothing fails on a timer.
- This deploy was the open launch gate (ADR-0017) and it **passed on 2026-07-28**: the live S3 Vectors KB
  create/update/delete lifecycle, the profile ARN, and the sidecar-vs-metadata-cap evidence are recorded in
  `docs/STEP0_CONSOLE_GATE.md`. **The binding cap is 1 KB custom metadata / 35 keys**, per the
  2026-09-24 amendment to D-25: 2 KB filterable / 50 keys is the *raw S3 Vectors service* limit,
  while a Bedrock Knowledge Base **on** S3 Vectors - which is what this is - binds tighter, and an
  over-limit sidecar fails the ingestion job. This line previously carried the looser figure and
  called 1 KB/35 "wrong", which errs in the dangerous direction: it claims headroom we do not have. The remaining gate **for the architecture switch** is the
  ~30-question cutover spot check. The destination-account experimental trial is a separate
  workstream with open slices - see `docs/PROJECT-PLAN.md` and
  `docs/plans/final-improvements-plan.md`.

## Deploy - the S3 Vectors engine, with real GitLab / Confluence ingestion
```bash
# 1) deploy so the token secrets exist (Step Functions sync turns ON once any exporter is configured)
pnpm exec cdk deploy RagIngestionStack RagRetrievalStack --require-approval any-change \
  --context allowedCidrs=<CIDR> --context modelArn=<ARN> \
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

## Publish the docs site + host the standalone app (S3 + CloudFront)
Two optional static-hosting stacks are added to the app **only by an explicit context flag** (`docsStack=true`, `webStack=true`; D-51), never by a build folder existing, so a
plain `cdk synth`/CI run is unaffected. Build the assets first, then deploy:
```bash
# Docs site (project-agent-style): build the MkDocs site, then deploy it
mkdocs build                       # -> site/
pnpm exec cdk deploy RagDocsStack --context docsStack=true --require-approval never   # -> CloudFront URL (stack output)

# Standalone chat app - use the helper (reads the /query URL from RagRetrievalStack, bakes it in,
# verifies it landed in the bundle, then deploys). This guards the footgun below.
./scripts/deploy-web.sh                                 # or --no-deploy to build+verify only

# ...equivalent by hand (MUST set VITE_RAG_API_BASE_URL or the app ships pointing at localhost:3000,
# giving "Failed to fetch" in the browser while the API itself is healthy):
cd frontend && VITE_RAG_API_BASE_URL="https://<api-id>.execute-api.eu-west-1.amazonaws.com/prod" \
  pnpm --filter standalone run build && cd ..
pnpm exec cdk deploy RagWebStack --context webStack=true --require-approval never     # -> CloudFront URL (stack output)
```
> ⚠️ **The chat app's backend URL is baked in at BUILD time** (`VITE_RAG_API_BASE_URL`). A plain
> `pnpm run build` defaults it to `http://localhost:3000`, so the deployed app POSTs to localhost and
> the browser shows **"Failed to fetch"** even though `/query` is healthy. `scripts/deploy-web.sh`
> prevents this by reading the live endpoint and asserting it is present in the bundle before deploy.
- Both serve from a **private S3 bucket via CloudFront Origin Access Control** (no public bucket).
- The app calls `/query` + `/feedback` cross-origin - the API has CORS enabled; access is still gated
  by the **IP allowlist** (the browser's office/VPN IP must be in `allowedCidrs`).
- The app's API URL is baked in at `vite build`, so on a fresh account rebuild with your own endpoint.

## Verify a deploy (smoke test)
After any `RagRetrievalStack` deploy, run the smoke test from an **allowlisted** machine - it asserts the live
contract (UI 200, grounded cited answer, honest refusal, idempotency-key rejection) and exits non-zero on failure:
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
- The text-only trial sets `captureAttachments=false` by default. Do not enable attachment capture
  or BDA extraction until the separate attachment gate is approved. That later opt-in requires
  both `--context captureAttachments=true` and `--context bdaProfileArn=<arn>`.
  **Those two flags are the DEV opt-in. Production cannot express it at all**, by design, and
  discovering that mid-deploy would be unpleasant — `infra/deployment-config.ts` locks it in four
  places: the config type declares `captureAttachments: false` as a literal rather than a boolean;
  `assertExactKeys` rejects `bdaProfileArn`/`bdaProjectArn` outright, so they cannot even appear in
  `deployment/production.json`; `parseDeploymentConfig` throws *"captureAttachments must be false
  for the text-only release"*; and `contextArguments` emits a hardcoded `captureAttachments=false`
  regardless of the file. So enabling attachments in production is a **reviewed code change**, not
  a configuration change — which is the intent, since the attachment gate is a separate approval
  ([ADR-0010](adr/0010-index-only-employee-readable-corpus.md) adjacent).

## Deploy - the legacy `RagStack` (already live; only if re-deploying it)
`RagStack` is the deployed proof and normally left alone. If you must re-deploy it, target it by name:
```bash
pnpm run diff RagStack --context allowedCidrs=<CIDR>
pnpm run deploy RagStack --context allowedCidrs=<CIDR> [--context gitlabProjects=...]
```

## Context flags
| Flag | Applies to | Default | Purpose |
|---|---|---|---|
| `allowedCidrs` | Retrieval / Rag | `203.0.113.0/24` (closed) | office/VPN CIDRs that may call `/query` (ADR-0009) |
| `allowedOrigins` | Retrieval / Rag | _(none)_ | CSV of exact cross-origin browser callers. Empty disables cross-origin access; the same-origin diagnostic console and authenticated Backstage server-side proxy remain available. |
| `modelArn` | Retrieval | _(none)_ | **required** `eu.` Haiku inference-profile ARN for `RetrieveAndGenerate` |
| `gitlabProjects` | Ingestion / Rag | _(none)_ | CSV of employee-readable repos to ingest (ADR-0010); empty = no ingestion |
| `confluenceSpaces` | Ingestion / Rag | _(none)_ | CSV of Confluence space keys to export; empty = no Confluence sync |
| `gitlabBaseUrl` | Ingestion / Rag | `https://gitlab.com` | self-managed GitLab base URL |
| `captureAttachments` | Ingestion / Rag | `false` | Explicit opt-in for Confluence binary attachment listing/download/capture; text-only stays OFF |
| `bdaProfileArn` | Ingestion / Rag | _(none)_ | BDA profile ARN; considered only when `captureAttachments=true` |
| `dailyCap` | Retrieval / Rag | `10` | day-one org-wide agentic query cap per UTC day; raise only after measured token cost and fairness review (ADR-0007) |
| `groundingThreshold` | Retrieval / Rag | adapter default | `AnswerPolicy` grounding threshold override. Range is **(0, 1]** — 0 is refused, because contextual grounding blocks what scores BELOW the threshold, so 0 blocks nothing while the guardrail still reports `BLOCK`/enabled. Default 0.7, provisional until calibration (ADR-0008). |
| `numberOfResults` / `suppressDeprecated` / `generationPromptTemplate` | Retrieval | adapter defaults | S3 Vectors runtime toggles (Codex Low escape hatches). **`generationPromptTemplate` is not an ordinary toggle: leave it `off`.** A custom generation template made *every* grounded query refuse on the first `RagRetrievalStack` deploy - `RetrieveAndGenerate` returned citations with empty `retrievedReferences`, and an answer without a resolvable citation is refused by design (D-23 in the decision log). The only validation is that the template contains `$search_results$`, which the broken one did, so nothing stops you repeating it. |
| `env=prod` | all | `dev` | RETAIN data/KB + termination protection (prod safety) |

## Workflow discipline (CLAUDE.md)
- **Laptop → dev only.** Always `cdk diff` before deploy.
- **Prod → GitLab CI only**, with a manual-approval gate showing `cdk diff`. Never deploy prod from a laptop.
- Tear down dev with `pnpm exec cdk destroy RagIngestionStack RagRetrievalStack` (dev buckets auto-empty; prod uses RETAIN).

## Cutover (ADR-0017)
After the S3 Vectors engine is deployed and the ~30-question side-by-side cutover spot check passes
(both `/query`s, identical frozen corpus, owner go/no-go): flip clients to the `RagRetrievalStack` endpoint,
then delete `RagStack` and `ManagedKbConstruct`. This - not a measured accuracy/cost bake-off - decides the
architecture.

## What the first (legacy) deploy taught us (the `[VERIFY]` items, now resolved live)
The 2026-06-23 proof provisions the Managed KB through `ManagedKbConstruct` with Lambda-backed custom
resources. That path remains valid, but the old broad statement "no native CloudFormation support" is now
too coarse: current AWS docs expose managed data-source pieces and S3 Vectors storage, while full native
managed-KB create/update/delete coverage still needs target-account proof. The first deploy gave the exact
live shapes:
- ✅ **`CreateKnowledgeBase` (MANAGED)** - accepted as built (`type: MANAGED`,
  `embeddingModelType: MANAGED`, no storage config). KB reached **ACTIVE**.
- ✅ **Data source `connectorParameters`** - corrected to `{ type:'S3', version:'1',
  connectionConfiguration:{ bucketName, bucketOwnerAccountId }, filterConfiguration:{ inclusionPrefixes } }`
  (a bucket **name**, not ARN; prefixes under `filterConfiguration`). Data source now **AVAILABLE**.
- ✅ **Ingestion op** - it's **`StartIngestionJob`**. An ingestion job indexed 10/10 seed docs.
- ✅ **Metadata sidecar** - the connector wants the **typed** `metadataAttributes`
  (`{value:{type:'STRING',stringValue:…}}`); ingestion emits that.

The genuinely-open S3 Vectors items (first dev deploy, cutover) are tracked in `docs/STEP0_CONSOLE_GATE.md`
and `docs/10_next_phase_vertical_slices.md`.
