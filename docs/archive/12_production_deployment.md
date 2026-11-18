> **Archived 2026-11-18 (D-110).** Historical record; it describes the production path as it was before D-110. Its laptop `cdk deploy` with `env=prod` is refused now; production runs only in GitLab CI. Its still-true content moved to docs/manual-cdk-deployment.md.

# Deploying to a separate (production) account

How to stand up the S3 Vectors engine in a **fresh, dedicated AWS account** - separate from the dev
account it was proven in. This is the production path; `DEPLOY.md` is the day-to-day/dev reference and
`docs/RUNBOOK.md` is the operations runbook. Region is **eu-west-1** everywhere (hard invariant #1).

> **What you deploy to prod:** only the S3 Vectors engine - **`RagIngestionStack` + `RagRetrievalStack`**.
> The old `RagStack` (Managed KB) was deleted on 2026-11-18 (D-109). Nothing else is deployable.

## 0. Before you touch the account - decide these
| Decision | Value you need |
|---|---|
| Generation model | the `eu.` inference-profile ARN (Haiku for cost, or Sonnet) - read live, never typed |
| GitLab repos to index | employee-readable, source-owner-approved (ADR-0010) |
| Confluence spaces to index | employee-readable, approved space keys (ADR-0010) |
| Daily query cap | default 10 agentic queries per UTC day; change with `--context dailyCap=N` only after measured cost and fairness review |

Write those into `deployment/production.json`, then **check them offline before anything touches
AWS**:

```bash
pnpm run deploy:validate --config deployment/production.json
```

That checks the file's **shape** — schema version, the exact context-key set, and ARN formats.
It reaches no network. Note it exits 0 on the checked-in template: structural validity is not
readiness, and it says so.

To see what is still unconfigured, run the review step locally:

```bash
pnpm run deploy:review --config deployment/production.json --review-output /tmp/review.json
```

It asserts readiness **before** it contacts AWS, so with the template it refuses immediately and
names all five fields at once — account id, model ARN, both text-source scopes, ops email —
writing no artifact. Once they are real it goes on to STS and the CDK diff, which do need AWS.

Two things it will tell you that are easy to get wrong:

- **Both text sources are required.** `gitlabProjects` *and* `confluenceSpaces` must be configured;
  GitLab alone does not pass, even though the stacks themselves run happily with one source. If you
  genuinely intend a single-source launch, that is a decision to make deliberately (and to change in
  `assertDeployableProductionConfig`), not something to discover from a failing pipeline.
- **The real deploy is GitLab CI only.** `deploy-production.ts deploy` refuses outside CI, so every
  placeholder you leave costs a pipeline run to discover. That is exactly what this command exists
  to avoid.

## 1. Account prerequisites (one-time, not CloudFormation)
```bash
export AWS_PROFILE=<prod-account profile>     # a DISTINCT profile/account from dev
export AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
aws sts get-caller-identity                    # CONFIRM you are in the prod account, not dev

pnpm install --frozen-lockfile
pnpm exec cdk bootstrap aws://<PROD_ACCOUNT_ID>/eu-west-1
```
Then, in the **prod account console**, enable Bedrock model access (eu-west-1): **Titan Text
Embeddings V2** (the KB embeds with it - KB creation fails without it) and your generation model
(the model you set as `modelArn`; models are configuration, D-45) via its `eu.` inference profile. Read the exact ARN live:
```bash
aws bedrock list-inference-profiles --region eu-west-1 \
  --query "inferenceProfileSummaries[?contains(inferenceProfileId,'haiku') || contains(inferenceProfileId,'sonnet')].[inferenceProfileId,inferenceProfileArn]" --output table
```

## 2. Deploy with production safety on (`env=prod`)
`--context env=prod` switches **termination protection ON** and every data store (corpus bucket, exact
table, S3 Vectors bucket/index, KB) to **`RETAIN`** - a stack replacement never deletes your data.
Always `cdk diff` with the exact flags first.
```bash
FLAGS="--context env=prod \
  --context modelArn=<eu. inference-profile ARN> \
  --context gitlabProjects=<group/repo-a,group/repo-b> \
  --context confluenceSpaces=<SPACEKEY1,SPACEKEY2> \
  --context confluenceBaseUrl=https://<your>.atlassian.net"

pnpm exec cdk diff  RagIngestionStack RagRetrievalStack $FLAGS
pnpm exec cdk deploy RagIngestionStack RagRetrievalStack --require-approval any-change $FLAGS
```
> **Prod deploys belong in CI, not a laptop** (`AGENTS.md`, Commands: Deploys). Wire the above into the
> GitLab pipeline behind a **manual-approval gate that shows `cdk diff`** (`.gitlab-ci.yml` has the
> commented `deploy_prod` stage as a starting point). The laptop path above is for the first
> bring-up / break-glass only.

## 3. Populate the source secrets (after deploy - CDK creates empty ones)
```bash
GITLAB_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?contains(LogicalResourceId,'GitlabToken')].PhysicalResourceId" --output text)
# Read it silently into a umask-077 file: a token passed as an argument lands in shell
# history and shows in `ps`. See docs/17_secrets_and_tokens.md.
umask 077
read -rs -p 'GitLab token (read_api, input hidden): ' TOKEN && echo
printf '{"token":"%s"}' "$TOKEN" > gl.json && unset TOKEN
aws secretsmanager put-secret-value --secret-id "$GITLAB_SECRET" --secret-string file://gl.json
rm -P gl.json

CONF_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?contains(LogicalResourceId,'ConfluenceToken')].PhysicalResourceId" --output text)
read -rs -p 'Confluence API token (input hidden): ' TOKEN && echo
printf '{"email":"svc@your.co","token":"%s"}' "$TOKEN" > cf.json && unset TOKEN
aws secretsmanager put-secret-value --secret-id "$CONF_SECRET" --secret-string file://cf.json
rm -P cf.json
```
Use a **service account** for both (not a person's PAT) so ingestion survives staff changes. See
`docs/13_connecting_data_sources.md` for scopes, and adding repos/spaces (the GitLab webhook there is design only, D-77).

## 4. First-run ingestion + verify
With `gitlabProjects`/`confluenceSpaces` set, the **Standard Step Functions sync** owns ingestion and
runs twice daily (03:00 and 15:00 UTC); the sample-corpus seed is OFF. Trigger the first run immediately instead of
waiting for the timer by **starting the state machine** - `start-ingestion-job` re-indexes what is
already in S3 and does not run the exporters at all, so it would neither fetch source content nor
take the per-source lease (see `docs/RUNBOOK.md` "Concurrent-sync safety" and "Re-ingest"). Then
smoke-test:
```bash
RAG_BASE_URL="$(aws cloudformation describe-stacks --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?contains(OutputKey,'QueryApiEndpoint')].OutputValue" --output text)" pnpm run smoke
```

## 5. Wire operations before real traffic
- **Subscribe a pager/email to the `OpsAlerts` SNS topic** (in `RagIngestionStack`) - it receives API
  5xx, Lambda error/throttle/latency, DLQ-visible, and sync-failure alarms.
- Confirm the **cost cap + kill-switch** (drill the kill-switch once per `docs/RUNBOOK.md`).
- Point your client(s) at the `QueryApiEndpoint`. The API is public (ADR-0019): any caller reaches it.

## 6. Prod safeguards recap
| Safeguard | How |
|---|---|
| Data survives replacement | `--context env=prod` → `RETAIN` |
| Accidental stack delete blocked | `--context env=prod` → termination protection |
| Only approved content indexed | `gitlabProjects`/`confluenceSpaces` source allowlists (ADR-0010) |
| Spend bounded | `dailyCap` + Budgets alarm → circuit-breaker → kill-switch (ADR-0007) |
| Access | public, unauthenticated API (ADR-0019) - cost bounded, confidentiality not |
| No cross-project collision | rag-system stacks are `Rag*`-namespaced (D-21) |

## Teardown (non-prod only)
`pnpm exec cdk destroy RagRetrievalStack RagIngestionStack`. Prod stacks have termination protection +
`RETAIN`; deliberately destroying prod requires disabling termination protection first and manually
emptying the S3 Vectors index (it only deletes when empty - D-22) and the RETAINed buckets.
