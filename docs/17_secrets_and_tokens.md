# Secrets & tokens for a fresh-account deployment

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page explains each token, secret and account setting in detail. It is a companion, not a deploy procedure.

Everything you must supply to stand up the RAG system on a **new AWS account / new machine** - what
each value is, where to get it, its scope, and how to set it. Nothing here is baked into the code;
it's all account-level toggles, deploy-time CDK **context**, or **Secrets Manager** values you
populate after the first deploy. Companion to `DEPLOYER.md` (the deploy steps) and
`13_connecting_data_sources.md` (per-source detail).

> **Golden rule:** never put a token in `cdk.json`, a context flag, an env var in code, or git. Tokens
> go **only** into Secrets Manager. CDK creates each secret with a random placeholder value. You replace it with the real token after the deploy. Deploy-time context
> is for **non-secret** config (ARNs, space keys).

## At-a-glance checklist (do these in order)
1. **AWS credentials** for the target account (region eu-west-1) + `cdk bootstrap`.
2. **Enable Bedrock model access** (console toggle): Titan Text Embeddings V2 **and** your Claude model.
3. **Deploy** with context: `modelArn` (+ `gitlabProjects`/`confluenceSpaces` if using real sources).
4. **Populate secrets** the deploy created: GitLab token, Confluence creds.
5. **Frontend**: point the app/plugin at the `/query` URL.

---

## 1. AWS account access (not a secret you store - your operator credentials)
| What | How | Notes |
|---|---|---|
| AWS credentials for the account | `aws sso login` / `aws configure`, region **eu-west-1** | The deploying principal needs broad create rights (CloudFormation, IAM, S3, Bedrock, DynamoDB, Lambda, API Gateway, Step Functions, Secrets Manager, SNS, Budgets, CloudFront). Admin for dev; a least-privilege deploy policy is a pre-launch item. |
| CDK bootstrap | `pnpm exec cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1` | One-time per account+region. |

> **Gotcha (found live):** CDK's SDK may not resolve an SSO token that `aws` CLI resolves. If
> `cdk deploy` says *"Unable to resolve AWS account"*, run
> `eval "$(aws configure export-credentials --profile <profile> --format env)"` first to export
> temporary credentials, then deploy.

## 2. Bedrock model access - an account console toggle (NOT a CDK resource)
Console → **Bedrock → Model catalog**, region **eu-west-1**. Request access, and submit the Anthropic use case form once per account. Enable:
| Model | Why | Required? |
|---|---|---|
| **Titan Text Embeddings V2** | The S3 Vectors KB embeds every chunk with it. **KB creation fails without it.** | **Yes** |
| **Claude Haiku 4.5** (via its `eu.` inference profile) | `RetrieveAndGenerate` generation | Yes |
| **Claude Sonnet 4.5** (via its `eu.` inference profile) | Do not use. Legacy since 2026-10-08 (D-52) and refused by Bedrock. For a stronger model, enable another Active Claude model. The answerability judge uses `answerabilityModelArn`, or `modelArn` when unset. | No |

Then read the exact inference-profile ARN **live** (never type it):
```bash
aws bedrock list-inference-profiles --region eu-west-1 \
  --query "inferenceProfileSummaries[?contains(inferenceProfileId,'haiku')||contains(inferenceProfileId,'sonnet')].[inferenceProfileId,inferenceProfileArn]" --output table
```

### 2a. Tagged application inference profile (model spend under the project tag)
Model calls made through a system `eu.` profile carry no `project` tag, so the budget filter
`user:project$rag-system` does not see them. CDK copies `modelArn` into a tagged application inference
profile (a copy of a model profile that carries your own tags) in `RagRetrievalStack`
([D-107](decision-log.md#d-107)). Deploy with the `eu.` profile ARN as `modelArn`. The copy is named
`RagRetrievalStack-generation-<hash>` and carries the `project` tag. The answerability judge gets its own
copy when `answerabilityModelArn` differs. A `modelArn` that is already an application inference profile
ARN passes through unchanged. Do not create the profile by hand.

1. Deploy with `MODEL_ARN` unset: `./scripts/deploy-dev.sh` reads the `eu.` profile ARN. Or put the `eu.` ARN
   in `deployment/production.json` as `context.modelArn`.
2. Confirm the copy and its tag after the deploy:
   ```bash
   aws bedrock list-inference-profiles --region eu-west-1 --type-equals APPLICATION
   aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn <RagRetrievalStack-generation-... ARN>
   ```
3. Activate `project` as a cost-allocation tag (Billing > Cost allocation tags). Otherwise the filter
   matches no spend ([ADR-0018](adr/0018-scope-the-daily-budget-to-this-projects-cost-allocation-tag.md)).
   "Tag keys not found: project" means the key has not reached Billing yet (up to 24 h after the
   first tagged resource). Try again the next day. In the dev account the tag has been active since 2026-11-25.

`scripts/deploy-dev.sh` and `pnpm run deploy:review` resolve every model ARN before CDK runs. They
print each model's destination regions and refuse any region outside `ALLOWED_MODEL_REGIONS`
(`infra/model-residency.ts`). The deploying principal needs `bedrock:GetInferenceProfile`.
The query role grants `InvokeModel` on the copy, its source profile and `foundation-model/*` in all Regions ([D-107](decision-log.md#d-107)). `[VERIFY]` until 1 live `/query` passes on the CDK-made copy.
On 2026-11-18 a hand-made application profile served a cited answer. The CDK-made copy (D-107) is not yet proven live.

## 3. Deploy-time CDK context (non-secret config)
Passed as `--context key=value` on `cdk deploy` (re-supply every deploy - context isn't persisted):
| Context flag | Value | Required? | Notes |
|---|---|---|---|
| `modelArn` | the `eu.` inference-profile ARN from §2; CDK makes the tagged copy (D-107, §2a) | **Yes** (RetrievalStack) | Without it the query Lambda fails fast at cold start. |
| `env` | `prod` for production | prod only | Turns on RETAIN + termination protection. |
| `gitlabProjects` | CSV of employee-readable repo paths | only for GitLab ingestion | Empty = GitLab off. Setting this turns the sample-corpus seed OFF. Shipped as the file `allowed-projects.json` in the exporter package, so a change needs a redeploy (D-121). |
| `confluenceSpaces` | CSV of Confluence **space keys** | only for Confluence | Empty = Confluence off. It does not change the seed: only `gitlabProjects` does (`infra/ingestion-stack.ts`). Shipped as `allowed-spaces.json` (D-121). |
| `confluenceBaseUrl` | `https://api.atlassian.com/ex/confluence/<cloudId>` for a scoped token (the default). `https://<site>.atlassian.net` only for a classic API token. | with `confluenceSpaces` | The wrong form for the token type gives HTTP 401 on every sync. `DEPLOYER.md` section 2, check 5, shows how to find the `<cloudId>`. |
| `gitlabBaseUrl` | self-managed GitLab base URL | if not gitlab.com | |
| `dailyCap` | org-wide question cap (default 40 per UTC day, D-177; production 125; every question counts, D-53) | no | Cost guard (ADR-0007); raise only after measured token-cost and fairness review. |

## 4. Secrets (Secrets Manager) - the actual tokens
CDK creates each secret with a random placeholder value. Replace it with the real token **after** the deploy. **Never echo a token to a terminal.**
| Secret (logical id) | JSON shape | Token source | Scope |
|---|---|---|---|
| **`GitlabToken`** | `{"token":"glpat-xxxx"}` | GitLab → Settings → Access Tokens (a group or project access token for a bot user, role Reporter) | **`read_api`** only. `read_repository` is not enough: GitLab scopes it to "Git-over-HTTP or the repository files API", and the exporter also calls `/projects/:id` and `/repository/tree` ([GitLab token scopes](https://docs.gitlab.com/security/tokens/access_token_scopes/), checked 2026-11-18). |
| **`ConfluenceToken`** | `{"email":"svc@you.co","token":"xxxx"}` | `id.atlassian.com/manage-profile/security/api-tokens` (service account) | read the approved spaces |

> ⚠️ **Do not pass the token as a command-line argument.** `--secret-string '{"token":"glpat-..."}'`
> writes the live token into your shell history permanently. It also exposes the token in the process table
> (`ps aux`) to every other user on the machine for as long as the call runs. That is worse than
> echoing it. It also breaks the rule in `manual-cdk-deployment.md`: never put a token in shell
> history.
>
> Read the token silently and hand the CLI a file instead. `read -rs` does not echo. `printf` is a shell
> builtin, so nothing forks with the token in its arguments. `umask 077` makes the file
> unreadable to anyone else before it exists.

Populate (find the ARN via the console or `list-secrets`):
```bash
GITLAB_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack --region eu-west-1 \
  --query "StackResources[?contains(LogicalResourceId,'GitlabToken')].PhysicalResourceId" --output text)

umask 077                                  # the file below is readable only by you
read -rs -p 'GitLab token (input hidden): ' TOKEN && echo
printf '{"token":"%s"}' "$TOKEN" > gl.json && unset TOKEN
aws secretsmanager put-secret-value --region eu-west-1 --secret-id "$GITLAB_SECRET" --secret-string file://gl.json
rm -P gl.json                              # BSD/macOS overwrite-then-unlink; use `shred -u` on Linux

CONF_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack --region eu-west-1 \
  --query "StackResources[?contains(LogicalResourceId,'ConfluenceToken')].PhysicalResourceId" --output text)

read -rs -p 'Confluence API token (input hidden): ' TOKEN && echo
printf '{"email":"svc@you.co","token":"%s"}' "$TOKEN" > cf.json && unset TOKEN
aws secretsmanager put-secret-value --region eu-west-1 --secret-id "$CONF_SECRET" --secret-string file://cf.json
rm -P cf.json
```
Rotating a token = another `put-secret-value` (no redeploy).

## 5. Frontend config (not secrets)
| Where | Value |
|---|---|
| Standalone app | build-time env `VITE_RAG_API_BASE_URL` = the `RagRetrievalStack.QueryApiEndpoint` (the `/query` API base). The API must be in mode `none` (ADR-0019) and list the page's origin in context `allowedOrigins` (D-86); otherwise the browser gets 403. |
| Backstage plugins | `app-config.yaml`: `rag.apiBaseUrl` (required) is the `QueryApiEndpoint` output; the backend plugin `@internal/plugin-rag-backend` checks the Backstage sign-in and forwards `/query` and `/feedback` there (D-90, D-91). `rag.proxySecret` (optional, a Backstage secret) is sent as `x-rag-proxy-secret` in API mode `secret-header` (D-95). The Backstage proxy is only a fallback (`rag.transport: proxy`). The API itself does not enforce the Backstage route in mode `none` (ADR-0019). Install guide: `frontend/packages/backstage-plugin-rag/README.md`. |

## 6. What is NOT needed (avoid over-provisioning)
- **Only 2 stacks.** You deploy only `RagIngestionStack` + `RagRetrievalStack`.
- **No SSO/Cognito** for the MVP `/query` (public API, no IP allowlist - ADR-0019). Backstage brings its own SSO if you use that leg.
- **No OpenSearch / reranker credentials** - hybrid search runs on the S3 Vectors index under the query role's IAM grant (D-180). The optional Rerank step on the Converse path (D-100) is a Bedrock call under the same role, not a credential.

## Security posture recap
- Tokens live only in Secrets Manager; rotate via `put-secret-value`.
- In mode `none`, `/query` and `/feedback` are public (ADR-0019). In mode `secret-header`, only the Backstage backend plugin can call them (ADR-0020). There is no IP allowlist.
- Cost is bounded by the org-wide **daily cap + kill-switch** (`docs/RUNBOOK.md` to operate it).
- Before handling sensitive corpora, read the encryption and network rows of the [AWS best-practices check](aws-best-practices-2026-11-18.md) (KMS keys, ticket 66).
