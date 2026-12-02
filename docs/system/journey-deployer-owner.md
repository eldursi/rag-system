# Journey 3: The deployer and the owner

This page explains who decides, who deploys, and what must happen next.

- The Owner approves sources, cost limits, and risk.
- The Deployer changes approved settings and deploys. The Deployer does not change code.
- The Developer deploys to the dev account from a laptop. Production deploys only through GitLab CI.

> Warning: the company GitLab pipeline has not run yet. Only a company GitLab run can prove the production path.

## Production deployment

### Choose what the system can use

The Owner approves each GitLab project or Confluence space. Each source must be employee-readable and Content-owner-approved.

The Deployer adds the approved source to `deployment/production.json`.
To remove a project or space, the Deployer removes it from the file and deploys the change.
The next sync marks its documents for removal. A successful Knowledge Base ingestion job removes their vectors.
For urgent removal, follow the [Content pause procedure](../RUNBOOK.md#content-pause-blocks-every-answer).

The Owner also sets the daily question cap, the monthly budget, and the model. The Deployer records these values in the same file.

### Check the change

The Deployer runs this check before a merge request:

```bash
pnpm run deploy:validate --config deployment/production.json
```

The check refuses unknown keys, secrets, a wrong stack list, and a non-EU model. It makes no AWS call.

Another person reviews the merge request. GitLab then runs the 6 validation jobs. Do not continue until every job is green.

### Review and deploy

The Deployer starts `deployment:review` and reads the full diff. The Owner gives written approval.

The Deployer then starts `deployment:production`. The job deploys only the reviewed revision and configuration. The first deploy takes about 15 to 30 minutes.

If either stack fails, read the first failed event. Stop and report the failure. Do not guess at a fix.

### Prove the service works

After a successful deploy:

1. The AWS administrator confirms the alert email.
2. The AWS administrator stores a token for each configured source in Secrets Manager.
3. The AWS administrator activates the `project` cost tag.
4. In `secret-header` mode, the AWS administrator and Backstage owner configure the shared secret.
   Follow [step 9 in the deployer guide](../deployer-guide.md#4-deploy-through-gitlab-ci).
5. The Deployer starts 1 sync.
6. The Deployer asks 1 question that an approved page can answer.

An unused source secret can stay a placeholder.

The answer must have at least 1 citation and must not be refused. A first sync of a long source list takes longer, because nobody has measured its time.

The cost tag can take up to 24 hours to appear and up to 24 more hours to activate. The monthly budget cannot set the Spend stop until the tag is active.

## Development deployment

### Run the checks

The Developer runs:

```bash
AWS_PROFILE=<profile> ./scripts/deploy-dev.sh --checks
```

The command prints a PASS or FAIL line for each check. Follow the fix line for any FAIL, then run the command again.

### Preview the change

The Developer runs `./scripts/deploy-dev.sh` with no flag. It prints a CDK diff. Read the diff before deployment.

### Deploy to the dev account

The Developer runs:

```bash
./scripts/deploy-dev.sh --deploy
```

The Developer must approve the IAM prompt. The `--yes` option skips this prompt for a terminal-less agent. The script then prints a quick check. Run it.

The command deploys `RagIngestionStack` and `RagRetrievalStack` to the dev account. It never deploys production from a laptop.

## Settings rules

| Setting | Rule |
|---|---|
| `dailyCap` | Use a positive number of questions per day. |
| `monthlyBudgetUsd` | Set at least `dailyCap` × 30 × 0.07. |
| `dailyBudgetUsd` | The daily alert budget. It does not stop spend. |
| `modelArn` | Use an `eu.` inference profile. Production must set it. |

## Related pages

- [Deployer guide](../deployer-guide.md): the production checklist and the required settings.
- [GitLab CI pipeline](../ci-pipeline.md): the validation and deployment jobs.
- [Deploy from a laptop](../deploy-dev-from-a-laptop.md): the dev account steps.
- [System map](system-map.md): the current status and open work.
