# Secrets & tokens for a fresh-account deployment

Everything you must supply to stand up the RAG system on a **new AWS account / new machine** - what
each value is, where to get it, its scope, and how to set it. Nothing here is baked into the code;
it's all account-level toggles, deploy-time CDK **context**, or **Secrets Manager** values you
populate after the first deploy. Companion to `12_production_deployment.md` (the deploy steps) and
`13_connecting_data_sources.md` (per-source detail).

> **Golden rule:** never put a token in `cdk.json`, a context flag, an env var in code, or git. Tokens
> go **only** into Secrets Manager (the CDK creates empty secrets; you fill them). Deploy-time context
> is for **non-secret** config (CIDRs, ARNs, space keys).

## At-a-glance checklist (do these in order)
1. **AWS credentials** for the target account (region eu-west-1) + `cdk bootstrap`.
2. **Enable Bedrock model access** (console toggle): Titan Text Embeddings V2 **and** your Claude model.
3. **Deploy** with context: `modelArn`, `allowedCidrs` (+ `gitlabProjects`/`confluenceSpaces` if using real sources).
4. **Populate secrets** the deploy created: GitLab token, Confluence creds.
5. **(Optional)** Jira live tier env, BDA profile ARN.
6. **Frontend**: point the app/plugin at the `/query` URL.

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
Console → **Bedrock → Model access → Manage model access**, region **eu-west-1**. Enable:
| Model | Why | Required? |
|---|---|---|
| **Titan Text Embeddings V2** | The S3 Vectors KB embeds every chunk with it. **KB creation fails without it.** | **Yes** |
| **Claude Haiku 4.5** (via its `eu.` inference profile) | `RetrieveAndGenerate` generation (cheapest). | Yes (or Sonnet) |
| **Claude Sonnet 4.5** (via its `eu.` inference profile) | Alternative/stronger generation; also the answerability judge. | One Claude model required |

Then read the exact inference-profile ARN **live** (never type it):
```bash
aws bedrock list-inference-profiles --region eu-west-1 \
  --query "inferenceProfileSummaries[?contains(inferenceProfileId,'haiku')||contains(inferenceProfileId,'sonnet')].[inferenceProfileId,inferenceProfileArn]" --output table
```

## 3. Deploy-time CDK context (non-secret config)
Passed as `--context key=value` on `cdk deploy` (re-supply every deploy - context isn't persisted):
| Context flag | Value | Required? | Notes |
|---|---|---|---|
| `modelArn` | the `eu.` inference-profile ARN from §2 | **Yes** (RetrievalStack) | Without it the query Lambda fails fast at cold start. |
| `allowedCidrs` | your office/VPN egress CIDR(s), comma-separated, e.g. `203.0.113.0/24` | **Yes in practice** | Defaults to a closed placeholder → nobody can call `/query`. This is your access control (ADR-0009). |
| `env` | `prod` for production | prod only | Turns on RETAIN + termination protection. |
| `gitlabProjects` | CSV of employee-readable repo paths | only for GitLab ingestion | Empty = GitLab off. |
| `confluenceSpaces` | CSV of Confluence **space keys** | only for Confluence | Empty = Confluence off. Setting this turns the sample-corpus seed OFF. |
| `confluenceBaseUrl` | `https://<you>.atlassian.net` | with `confluenceSpaces` | |
| `gitlabBaseUrl` | self-managed GitLab base URL | if not gitlab.com | |
| `bdaProfileArn` | a Bedrock Data Automation profile ARN | only for image extraction | Empty = BDA off. |
| `dailyCap` | org-wide agentic query cap (default 10 per UTC day) | no | Cost guard (ADR-0007); raise only after measured token-cost and fairness review. |

## 4. Secrets (Secrets Manager) - the actual tokens
The CDK creates these **empty**; populate them **after** deploy. **Never echo a token to a terminal.**
| Secret (logical id) | JSON shape | Token source | Scope |
|---|---|---|---|
| **`GitlabToken`** | `{"token":"glpat-xxxx"}` | GitLab → Settings → Access Tokens (a group or project access token for a bot user, role Reporter) | **`read_api`** only. `read_repository` is not enough: GitLab scopes it to "Git-over-HTTP or the repository files API", and the exporter also calls `/projects/:id` and `/repository/tree` ([GitLab token scopes](https://docs.gitlab.com/security/tokens/access_token_scopes/), checked 2026-11-18). |
| **`ConfluenceToken`** | `{"email":"svc@you.co","token":"xxxx"}` | `id.atlassian.com/manage-profile/security/api-tokens` (service account) | read the approved spaces |

> ⚠️ **Do not pass the token as a command-line argument.** `--secret-string '{"token":"glpat-..."}'`
> writes the live token into your shell history permanently, and exposes it in the process table
> (`ps aux`) to every other user on the machine for as long as the call runs. That is worse than
> echoing it, and it contradicts the rule in `manual-cdk-deployment.md`: never put a token in shell
> history. This page used to show exactly that, on the line after telling you not to echo one.
>
> Read it silently and hand the CLI a file instead. `read -rs` does not echo, `printf` is a shell
> builtin so nothing forks with the token in its arguments, and `umask 077` makes the file
> unreadable to anyone else before it exists.

Populate (find the ARN via the console or `list-secrets`):
```bash
GITLAB_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?contains(LogicalResourceId,'GitlabToken')].PhysicalResourceId" --output text)

umask 077                                  # the file below is readable only by you
read -rs -p 'GitLab token (input hidden): ' TOKEN && echo
printf '{"token":"%s"}' "$TOKEN" > gl.json && unset TOKEN
aws secretsmanager put-secret-value --secret-id "$GITLAB_SECRET" --secret-string file://gl.json
rm -P gl.json                              # BSD/macOS overwrite-then-unlink; use `shred -u` on Linux

CONF_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?contains(LogicalResourceId,'ConfluenceToken')].PhysicalResourceId" --output text)

read -rs -p 'Confluence API token (input hidden): ' TOKEN && echo
printf '{"email":"svc@you.co","token":"%s"}' "$TOKEN" > cf.json && unset TOKEN
aws secretsmanager put-secret-value --secret-id "$CONF_SECRET" --secret-string file://cf.json
rm -P cf.json
```
Rotating a token = another `put-secret-value` (no redeploy).

## 5. Jira live tier (optional) - env on the query Lambda
The Jira overlay (current issue status at query time) is OFF unless all three are set on the query
Lambda; otherwise the production default is a no-op. Provide `JIRA_BASE_URL`, `JIRA_EMAIL`,
`JIRA_API_TOKEN` (a service account's Atlassian token). Wire them via the RetrievalStack (mirror the
Confluence secret pattern) rather than plaintext env.

## 6. Frontend config (not secrets)
| Where | Value |
|---|---|
| Standalone app | build-time env `VITE_RAG_API_BASE_URL` = the `RagRetrievalStack.QueryApiEndpoint` (the `/query` API base). The app's `/query`+`/feedback` calls need the browser's IP in `allowedCidrs`. |
| Backstage plugin | `app-config.yaml`: a `proxy` endpoint to the RAG API (set `proxy.reviveConsumedRequestBodies: true` - both plugin requests are POSTs with JSON bodies). `rag.apiBaseUrl` is OPTIONAL: the plugin asks Backstage's `discoveryApi` where the proxy is, which stays correct when app and backend are served from different origins (D-30). Then only Backstage's egress IP needs allowlisting, and Backstage SSO gates users. See `docs/plans/frontend-chat-architecture-plan.md`. |

## 7. What is NOT needed (avoid over-provisioning)
- **No customer Bedrock model access for the legacy `RagStack`** (MANAGED KB) - but you don't deploy `RagStack` to a fresh prod account anyway (only `RagIngestionStack` + `RagRetrievalStack`).
- **No SSO/Cognito** for the MVP `/query` (IP allowlist only - ADR-0009). Backstage brings its own SSO if you use that leg.
- **No OpenSearch / reranker credentials** - S3 Vectors is semantic-only (ADR-0017).

## Security posture recap
- Tokens live only in Secrets Manager; rotate via `put-secret-value`.
- `/query` + `/feedback` are gated by the resource-policy **IP allowlist** (`allowedCidrs`).
- Cost is bounded by the org-wide **daily cap + kill-switch** (`docs/RUNBOOK.md` to operate it).
- Consider the AWS-SRA follow-ups in `16_aws_architecture_review.md` (KMS CMK, VPC/PrivateLink) before handling sensitive corpora.
