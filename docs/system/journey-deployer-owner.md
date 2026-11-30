# Journey 3: The deployer and the owner

- Part of the [user journeys](journeys.md). The words follow the [glossary](../glossary.md).
- Each source names the file and the symbol. The [user journeys](journeys.md) page gives the full source rule.
- A bare file name means the full path named earlier in the same table.

**The 2 roles** (`AGENTS.md`, "Two roles"):

- **Owner:** decides.
- **Deployer:** configures and deploys, and changes no code.
- **Warning: the company GitLab pipeline has not run yet.** The repo remote is GitHub. Only a real run in the
  company GitLab can prove that it works (`docs/ci-pipeline.md`, the page intro).

**Part 1 of 6 - the owner picks a source (3a).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  A1["Owner picks a GitLab project or Confluence space"] --> A2{"Employee-readable<br/>and Content-owner-approved?"}
  A2 -->|"no"| A3["Not added<br/>rule 7 in AGENTS.md"]
  A2 -->|"yes"| A4["Add it to gitlabProjects or confluenceSpaces<br/>in deployment/production.json"]
  A4 --> C0["Deployer runs deploy:validate<br/>on the file"]

  classDef bad fill:#f08a9633,stroke:#b8323f,stroke-width:2px
  class A3 bad
```

**Part 2 of 6 - the owner picks the cap, the budget and the model (3b).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  B1["Owner picks the daily cap, the budget<br/>and the model"] --> B2["Edit dailyCap, monthlyBudgetUsd, modelArn<br/>in deployment/production.json"]
  B2 --> C0["Deployer runs deploy:validate<br/>on the file"]
```

**Part 3 of 6 - the deployer validates and the pipeline checks (3c).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  subgraph PROD["3c: Deployer, company account, GitLab CI"]
    direction TB
    C0["Deployer runs deploy:validate<br/>on the file"] --> C1{"File valid?"}
    C1 -->|"no"| C1X["Fix the key the error names"]
    C1 -->|"yes"| C2["Merge request, review,<br/>merge to the protected branch"]
    C2 --> C3["7 validation jobs run"]
    C3 --> C4{"All 7 green?"}
    C4 -->|"no"| C4X["Stop and report"]
    C4 -->|"yes"| C5["Click deployment:review<br/>manual job"]
  end

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class C1X,C4X warn
```

**Part 4 of 6 - the review and the production deploy (3c).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  subgraph PROD["3c: Deployer, company account, GitLab CI"]
    direction TB
    C5["Click deployment:review<br/>manual job"] --> C6["Owner reads the diff<br/>and says yes in writing"]
    C6 --> C7["Click deployment:production<br/>manual job"]
    C7 --> C8{"Both stacks<br/>CREATE or UPDATE_COMPLETE?"}
    C8 -->|"no"| C8X["Read the first failed event<br/>and stop and report"]
  end

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class C8X warn
```

**Part 5 of 6 - the Deployer steps after the deploy (3c).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  C8{"Both stacks<br/>CREATE or UPDATE_COMPLETE?"}
  C8 -->|"yes"| C9["Deployer steps: confirm alert email,<br/>put in 2 tokens, activate cost tag"]
  C9 --> C10["Start 1 sync and ask 1 question"]

  classDef good fill:#6fcf8633,stroke:#1f8a43,stroke-width:2px
  class C10 good
```

**Part 6 of 6 - the Developer deploys to the dev account (3d).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  subgraph DEV["3d: Developer, dev account, laptop"]
    direction TB
    D1["AWS_PROFILE=... deploy-dev.sh --checks"] --> D2{"All checks PASS?"}
    D2 -->|"no"| D2X["Apply the fix line, run again"]
    D2 -->|"yes"| D3["deploy-dev.sh<br/>preview with cdk diff"]
    D3 --> D4["Read the diff"]
    D4 --> D5["deploy-dev.sh --deploy<br/>Developer approves the security prompt"]
    D5 --> D6["Run the quick check"]
  end

  classDef good fill:#6fcf8633,stroke:#1f8a43,stroke-width:2px
  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class D6 good
  class D2X warn
```

## What each person does

| Step | The person does or sees | The system does (component) | How long | Source |
|---|---|---|---|---|
| 3a. Approve a source | The owner answers: "Which GitLab projects may the system index? Give each full path." A group is not enough. Same for Confluence space keys. The source must be employee-readable and Content-owner-approved. The deployer adds the paths to `deployment/production.json`. | Validation, then CDK (see "What happens to a source list" below the table). A removed entry gets removal markers. | A redeploy plus the next sync (up to 19 h, [Journey 2](journey-content-owner.md)). | `AGENTS.md`, rule 7; `DEPLOYER.md`, "Questions for the owner before you start" and "Long project and space lists"; `infra/deployment-config.ts` (`parseDeploymentConfig`, `assertDeployableProductionConfig`); `infra/constructs/source-export-construct.ts` (`bundledFiles` in `SourceExportConstruct`) |
| 3a (dev). Add a source in dev | Passes `--context gitlabProjects=<group>/<project>` to `./scripts/deploy-dev.sh`, after Content owner approval. The dev guide says to leave sources unset by default. | The script passes extra arguments to `cdk`. A configured source switches the seed corpus off. | A redeploy. | `docs/deploy-dev-from-a-laptop.md`, "Deployer-editable settings", "Step 13: Index the sample corpus, then run the quick check" and "Context flags"; `scripts/deploy-dev.sh` (main body, the `CTX` and `EXTRA` arguments) |
| 3b. Set the cap, budget or model | The owner answers: how many questions per day, and what monthly spend stops the service. The deployer edits the keys in "The cap, budget and model keys" below the table. `deployment/production.json` holds 125 and 263 now, with placeholder ids. | `dailyCap` becomes the context the cost guard reads. The budget sets the Spend stop at 100 % of the month. | A redeploy. | `deployment/production.json` (`modelArn`, `dailyCap`, `monthlyBudgetUsd`); `infra/deployment-config.ts` (`parseDeploymentConfig`); `infra/config.ts` (`DEFAULT_DAILY_CAP`); `infra/constructs/cost-control-construct.ts` (`CostControlConstruct`: the monthly and daily budgets); `DEPLOYER.md`, "Questions for the owner before you start" and "The file, filled" |
| 3b (note). The budget rule | `DEPLOYER.md` says `monthlyBudgetUsd` must be at least `dailyCap` x 30 x 0.07. | An architecture test checks the rule on the checked-in `deployment/production.json`. No deploy-time check exists: a search of `infra/` and `scripts/` for the factor 0.07 found nothing `[VERIFY]`. | - | `DEPLOYER.md`, "The file, filled"; `tests/architecture/cost-controls.architecture.test.ts` ("the checked-in production cap is covered by its monthly budget (D-147)") |
| 3c. Check the file | Runs `pnpm run deploy:validate --config deployment/production.json`. Sees "Deployment configuration is structurally valid (sha256 …)". | The command refuses unknown keys, secrets, a wrong stack list and a non-EU model. It makes no AWS call. | Seconds (estimate). | `DEPLOYER.md`, "The file, filled"; `infra/deployment-config.ts` (`parseDeploymentConfig`, `assertNoSecretKeys`) |
| 3c. Validate in CI | Opens a merge request. Another person reviews and merges it. The 7 `validate` jobs run on every branch. | GitLab runs `backend`, `ingestion`, `eval-harness`, `eval-gate`, `documentation`, `frontend` and `backstage-plugin`. | Not measured: the pipeline has not run `[VERIFY]`. | `docs/ci-pipeline.md`, "Job graph"; `DEPLOYER.md`, "4. Deploy through GitLab CI" |
| 3c. Review | Clicks `deployment:review` (manual). Reads the whole diff in the job log. In a new account every resource is an addition. | `pnpm run deploy:review` writes `deployment-review.json`. That artifact expires after 1 day. | Get the "yes" and deploy within 1 day. | `.gitlab-ci.yml` (job `deployment:review`); `DEPLOYER.md`, "4. Deploy through GitLab CI" |
| 3c. Approve | The Owner says "yes" in writing. | Nothing. The click on the next job is the approval. | - | `DEPLOYER.md`, "4. Deploy through GitLab CI" |
| 3c. Deploy | Clicks `deployment:production` (manual, protected environment `production`). | `pnpm run deploy:production` deploys only the stacks, revision, config hash and account that the review recorded. The jobs exist only when the protected variable `DEPLOYMENT_ENABLED` is `true`. | The first deploy takes 15 to 30 minutes (`DEPLOYER.md` estimate). | `.gitlab-ci.yml` (job `deployment:production`); `docs/ci-pipeline.md`, "Gates on the production jobs"; `DEPLOYER.md`, "4. Deploy through GitLab CI" |
| 3c. Later change | Edits `deployment/production.json` or code through a merge request. Runs review, reads the diff, gets a "yes", deploys. | CDK updates the 2 stacks. Same gates as the first deploy. | A change takes minutes `[VERIFY]` (no later deploy has run). | `DEPLOYER.md`, "4. Deploy through GitLab CI" |
| 3c. Deployer steps | Confirms the alert email. Puts the 2 tokens into Secrets Manager. In mode `secret-header`, the Backstage administrator sets the shared secret. Activates the `project` cost tag. | The cost tag lets the budget see spend. Without it the monthly budget never sets the Spend stop. Until the tokens are in, every sync fails with HTTP 401. | The tag takes up to 24 h to appear and up to 24 h more to activate. | `DEPLOYER.md`, "4. Deploy through GitLab CI" |
| 3c. Prove it | Starts 1 sync, then asks 1 question that an approved page answers. Sees `"refused":false` and at least 1 citation. | ExportAll then IngestAll run. Each answered call uses 1 unit of the daily cap. | The first sync of a long list is about 6 h plus indexing (estimate). | `DEPLOYER.md`, "5. Prove it works" |
| 3d. Dev: pre-deploy checks | Runs `AWS_PROFILE=<profile> ./scripts/deploy-dev.sh --checks`. Sees 1 PASS or FAIL line for each check, with the fix. | Read-only checks: identity, region, CDK bootstrap, the models (profile, access, lifecycle, 1 probe call, the tagged profile), the Anthropic use case, the model Region check and the EU guardrail profile, the alert email and its subscription, the `project` cost tag and the Cost Anomaly monitor. It exits 1 on a FAIL. | Seconds to a minute (estimate). | `scripts/deploy-dev.sh` (usage header, `pre_deploy_checks`); `docs/deploy-dev-from-a-laptop.md`, "Step 9: Run the pre-deploy checks" |
| 3d. Dev: preview | Runs `./scripts/deploy-dev.sh` with no flag. Reads the `cdk diff`. | Without `--deploy` the script only runs `cdk diff`. It reads the model ARN live from Bedrock. | Seconds (estimate). | `scripts/deploy-dev.sh` (usage header; step 1, the model ARN lookup); `docs/deploy-dev-from-a-laptop.md`, "Step 10: Preview" |
| 3d. Dev: deploy | Runs `./scripts/deploy-dev.sh --deploy`. The Developer approves the IAM prompt (`--yes` skips it, for a terminal-less agent). Runs the quick check it prints. | `cdk deploy RagIngestionStack RagRetrievalStack` with the context. Production never deploys from a laptop. | Not fixed in code `[VERIFY]`. | `scripts/deploy-dev.sh` (usage header on `--yes`; the `--deploy` branch); `docs/deploy-dev-from-a-laptop.md`, "Step 11: Deploy. HUMAN ONLY: approve the security prompt" |

**What happens to a source list** (step 3a). Production needs at least 1 source; the lists ship as files in the exporter package.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30}}}%%
flowchart TD
  P1["deployment/production.json<br/>gitlabProjects, confluenceSpaces"] --> P2["parseDeploymentConfig<br/>checks the keys"]
  P2 --> P3{"assertDeployableProductionConfig:<br/>at least 1 source, no half source?"}
  P3 -->|"no"| P3X["Refused"]
  P3 -->|"yes"| P4["CDK writes allowed-projects.json<br/>and allowed-spaces.json into the exporter package"]
  P4 --> P5["The next sync reads the new list"]

  classDef bad fill:#f08a9633,stroke:#b8323f,stroke-width:2px
  class P3X bad
```

**The cap, budget and model keys** (step 3b). Source: `infra/deployment-config.ts` (`parseDeploymentConfig`);
`infra/config.ts` (`DEFAULT_DAILY_CAP`); `DEFAULT_MONTHLY_BUDGET_USD` (84) and `DEFAULT_DAILY_BUDGET_USD` (20), also in `infra/config.ts`.

| Key | Rule | Default without the key |
|---|---|---|
| `dailyCap` | A positive integer | 40 questions a day |
| `monthlyBudgetUsd` | At least `dailyCap` x 30 x 0.07 (`DEPLOYER.md`) | 84 USD a month |
| `dailyBudgetUsd` | `dailyCap` x 0.07, rounded up, when over 20 (`DEPLOYER.md`) | 20 USD a day, alert only |
| `modelArn` | An `eu.` inference profile; a non-EU model is refused | None: production must set it |
