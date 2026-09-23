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

```bash
npm run deploy:validate -- --config deployment/production.json
npm run deploy:review -- --config deployment/production.json --review-output deployment-review.json
GITLAB_CI=true npm run deploy:production -- --config deployment/production.json --review-input deployment-review.json
```

`review` asserts the live STS account before `cdk diff`, then records the checked-out revision and
the byte hash of the configuration. `deploy` is blocked outside GitLab CI and accepts only that
same revision, configuration hash, account, and two-stack target. The GitLab jobs retain the review
artifact between their protected manual gates. A fresh account still needs bootstrap, scoped
short-lived CI credentials, source-secret population, initial text sync/re-index, and destination
acceptance evidence; this contract does not claim any of those actions happened.
