# Production deployment configuration

`production.json` is the checked-in, non-secret deployment contract for the two target stacks:
`RagIngestionStack` then `RagRetrievalStack`. It deliberately contains non-routable placeholders
until the dedicated destination account and approved text sources exist. It is valid as a schema
contract, but `review` and `deploy` reject every placeholder before contacting CDK.

Do not put credentials, source tokens, passwords, or secret values in this directory. Populate
secrets only after the stacks create their Secrets Manager entries. Replace the placeholders in a
reviewed commit with the destination account ID, a confirmed eu-west-1 model-profile ARN, source
owner-approved GitLab projects, Confluence spaces, and real network values. Keep
`captureAttachments` false for the text-only trial. The file also pins the daily cap, grounding
threshold, retrieval breadth, deprecation filter, generation-template mode, and query-decomposition
mode so a redeploy cannot silently reset those runtime choices.

The production commands are intentionally GitLab-oriented:

The first two run anywhere. The third runs **only inside a GitLab job**, and the listing below is
what that job's script contains - not something to paste into a terminal:

```bash
# locally, or in CI:
npm run deploy:validate -- --config deployment/production.json
npm run deploy:review -- --config deployment/production.json --review-output deployment-review.json

# inside the protected manual GitLab job ONLY. The runner sets GITLAB_CI itself; you never do.
npm run deploy:production -- --config deployment/production.json --review-input deployment-review.json
```

> ⚠️ **Do not set `GITLAB_CI=true` yourself to run the third command locally.** This page used to
> show it as a shell prefix, which made a production bypass look like the documented procedure.
> The gate is what makes the rest safe: `deploy` runs `cdk deploy --require-approval never`
> *because* GitLab's protected manual job is the approval gate. Defeat the gate and you get a
> production deploy with approval prompts disabled **and** nothing approving it. The review
> artifact still binds revision, config hash, account and target stacks - so this is not a total
> bypass - but the human approval, which is the point of the whole path, is simply gone.

**What actually makes that gate "protected" is one GitLab setting, and it lives outside this repo.**
Both deploy jobs are `when: manual` behind `rules: if $DEPLOYMENT_ENABLED == "true"` (else
`when: never`), so the variable is what decides whether the job exists at all. It must be a
**protected** CI/CD variable, which is what confines these jobs to protected branches - nothing in
this repository can enforce that. `deploy-production.ts` checks only `GITLAB_CI === 'true'`, and
every GitLab runner sets that, on every branch. So if the variable is created unprotected, the
production deploy job appears on feature branches too, and only the manual click plus a protected
`production` environment stand in front of it. Set it protected; verify it in
**Settings -> CI/CD -> Variables** before the first real deploy.

If you would rather have this enforced than remembered, GitLab exposes `CI_COMMIT_REF_PROTECTED`,
and `deploy-production.ts`'s gate is one line and already takes its environment injected - so a
protected-branch check is a small change. It is left as your call deliberately: this pipeline has
never completed against a real account, and a new blocking condition whose failure looks identical
to a breach attempt is a poor thing to meet for the first time mid-deploy.

`review` asserts the live STS account before `cdk diff`, then records the checked-out revision and
the byte hash of the configuration. `deploy` is blocked outside GitLab CI and accepts only that
same revision, configuration hash, account, and two-stack target. The GitLab jobs retain the review
artifact between their protected manual gates. A fresh account still needs bootstrap, scoped
short-lived CI credentials, source-secret population, initial text sync/re-index, and destination
acceptance evidence; this contract does not claim any of those actions happened.
