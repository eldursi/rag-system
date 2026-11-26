# Production deployment configuration

> **Start page for the company account: [`DEPLOYER.md`](../DEPLOYER.md).** This page is the reference for the production configuration contract in `production.json`. The deploy steps are in `DEPLOYER.md`.

`production.json` is the checked-in, non-secret deployment contract for the two target stacks:
`RagIngestionStack` then `RagRetrievalStack`. It deliberately contains non-routable placeholders
until the dedicated destination account and approved text sources exist. It is valid as a schema
contract, but `review` and `deploy` reject every placeholder before contacting CDK.

Do not put credentials, source tokens, passwords, or secret values in this directory. Populate
secrets only after the stacks create their Secrets Manager entries. Replace the placeholders in a
reviewed commit with the destination account ID, a confirmed eu-west-1 model-profile ARN, source
owner-approved GitLab projects, Confluence spaces or both (at least 1 source, D-158). The
file also pins the daily cap, grounding
threshold, retrieval breadth, deprecation filter, and query-decomposition
mode so a redeploy cannot silently reset those runtime choices.

`context.apiProtection` is an optional deployer-editable setting (D-63). It selects how the `/query`
API is protected. 2 values are allowed (ADR-0020, D-95):

- `none` (also when unset): the public API of ADR-0019.
- `secret-header`: the query Lambda accepts a request only with the header `x-rag-proxy-secret`
  equal to the `ProxySecret` secret that `RagRetrievalStack` creates. Anonymous callers get 403
  `request/forbidden` before the cost guard, so they cannot use up the daily cap. After the
  deploy, set the secret value in AWS and the same value as `rag.proxySecret` in the Backstage
  host (the plugin README at `frontend/packages/backstage-plugin-rag/README.md` has the 2 steps).
  The value never goes in this directory.

Any other value fails validation and synth with the list of allowed modes. This repository has no third
mode. If the target account uses another pattern (for example IAM or a private API), adding one needs a new ticket and ADR.

Cost controls take 4 optional settings (D-84, ADR-0007 and ADR-0018 amendments). Unset keeps the
stack defaults:

- `context.monthlyBudgetUsd` (default 84, D-178): the tag-scoped monthly budget. It alerts OpsAlerts at
  50 % and 80 % actual and 100 % forecast, and trips the kill-switch at 100 % actual.
- `context.dailyBudgetUsd` (default 20): the tag-scoped daily budget. It only alerts OpsAlerts.
- `context.organizationManagementAccount` (default `false`): set `true` only when the destination
  is the AWS Organizations management account. Then the anomaly monitor watches the `project` tag.
  Otherwise it watches AWS services, and an account can hold only 1 AWS-services monitor: if the
  destination already has one, the deploy fails. Check **Billing and Cost Management → Cost Anomaly
  Detection → Cost monitors** before the first deploy.
- `context.anomalyMonitorArn` (default unset): an `arn:aws:ce::<12 digits>:anomalymonitor/<uuid>`
  string. Set it when the account already holds its 1 AWS-services monitor (the first dev deploy
  failed with "Limit exceeded" for this reason). OpsAlerts then subscribes to that monitor and the
  stack creates none. Find the ARN with `aws ce get-anomaly-monitors`; the dev preflight
  (`./scripts/deploy-dev.sh --preflight`) fails and prints the ARN when it is needed.

Both budgets see spend only after the `project` cost-allocation tag is active, which takes up to
48 h. Budgets data updates up to 3 times a day, so the daily question cap stays the real-time limit.

Models and the generation path take 5 optional settings (D-104, D-180; D-99 and D-100 left them to dev
context). Unset keeps the stack defaults. Validation refuses an unknown value:

- `context.generationPath` (default `converse`, D-180): `retrieve-and-generate` is the rollback to 1
  `RetrieveAndGenerate` call (D-100).
- `context.retrievalMode` (default `hybrid` on the `converse` path, D-180): `semantic` uses the Knowledge
  Base `Retrieve` instead of the S3 Vectors hybrid search. `hybrid` with `retrieve-and-generate` fails synth.
  `pnpm run deploy:review` refuses a vector index that is not `ENHANCED` (`indexModeVerdict`).
- `context.rerankerModelArn` (default unset): a foundation-model ARN in an allowed EU region, used
  only on the `converse` path. The ARN must be in eu-central-1, the only EU Region with Rerank (D-111). The production
  residency check (`scripts/deploy-production.ts`) does not resolve this ARN yet (D-104 open item).
- `context.guardrailTier` (default `classic`): `standard` routes both guardrails through the EU
  guardrail profile `eu.guardrail.v1:0` (D-99). The contextual-grounding filter stays Classic:
  CloudFormation has no tier setting for it.
- `context.embeddingModelArn` (default Titan Text Embeddings V2,
  `arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0`): a foundation-model ARN
  in eu-west-1. **One-way door (D-22):** a change replaces the Knowledge Base, and every document
  must be ingested again. The vector index stays at 1024 dimensions, so the new model must output
  1024 dimensions.

The query Lambda's environment variables, and the context key that sets each one, are listed in
`contracts/query-lambda-env.contract.json` (D-104).

The production target is always the 2 stacks above.

`context.modelArn` is the `eu.` system inference profile, for example the `eu.` Claude Haiku 4.5
profile. You do not create an application inference profile by hand: CDK creates it. An
application inference profile is a copy of a model profile that carries your own tags.
`RagRetrievalStack` copies `modelArn` into one with the tag `project=rag-system`, and the query
Lambda calls that copy. The tag lets the budget see model spend (D-107). `answerabilityModelArn`,
when set to a different model, gets its own copy. If you already made an application inference
profile by hand, you can put its ARN in `modelArn`; the stack then uses it as it is.

The production commands are intentionally GitLab-oriented:

The first two run anywhere. The third runs **only inside a GitLab job**, and the listing below is
what that job's script contains - not something to paste into a terminal:

```bash
# locally, or in CI:
pnpm run deploy:validate --config deployment/production.json
pnpm run deploy:review --config deployment/production.json --review-output deployment-review.json

# inside the protected manual GitLab job ONLY. The runner sets GITLAB_CI itself; you never do.
pnpm run deploy:production --config deployment/production.json --review-input deployment-review.json
```

> ⚠️ **Do not set `GITLAB_CI=true` yourself to run the third command locally.** This page used to
> show it as a shell prefix, which made a production bypass look like the documented procedure.
> The gate is what makes the rest safe: `deploy` runs `cdk deploy --require-approval never`
> *because* GitLab's protected manual job is the approval gate. Defeat the gate and you get a
> production deploy with approval prompts disabled **and** nothing approving it. The review
> artifact still binds revision, config hash, account and target stacks - so this is not a total
> bypass - but the human approval, which is the point of the whole path, is simply gone.

**What actually makes that gate "protected" is one GitLab setting, and it lives outside this repo.**
Both deploy jobs are `when: manual` behind `rules: if $DEPLOYMENT_ENABLED == "true" &&
$CI_PIPELINE_SOURCE != "merge_request_event"` (else `when: never`, D-103), so the variable is what
decides whether the job exists at all, and a merge-request pipeline never has it. It must be a
**protected** CI/CD variable, which is what confines these jobs to protected branches - nothing in
this repository can enforce that. `deploy-production.ts` checks only `GITLAB_CI === 'true'`, and
every GitLab runner sets that, on every branch. So if the variable is created unprotected, the
production deploy job appears on feature branches too, and only the manual click plus a protected
`production` environment stand in front of it. Set it protected; verify it in
**Settings -> CI/CD -> Variables** before the first real deploy.

An open owner decision (D-87): `deploy-production.ts` could also refuse unless
`CI_COMMIT_REF_PROTECTED` is `true`. That gate is one line and is not added yet.

`review` asserts the live STS account before `cdk diff`, then records the checked-out revision and
the byte hash of the configuration. `deploy` is blocked outside GitLab CI and accepts only that
same revision, configuration hash, account, and two-stack target. The GitLab jobs retain the review
artifact between their protected manual gates. A fresh account still needs bootstrap, scoped
short-lived CI credentials, source-secret population, initial text sync/re-index, and destination
acceptance evidence; this contract does not claim any of those actions happened.
