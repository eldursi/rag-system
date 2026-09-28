# Deploying to a new AWS account, by hand

This guide is for one job: **you have a fresh AWS account and you want this system running in it,
and you are doing every step yourself.** No agent, no CI, no prior knowledge of this repo assumed.

Every command here is meant to be copied and pasted. After each one there is a line telling you
what a good result looks like, so you never have to guess whether it worked.

This is the only place the procedure is written out. When you are done,
[manual-cdk-deployment.md](manual-cdk-deployment.md) covers what comes after it — the production
path, and the proof required before anyone else uses the system. [DEPLOY.md](DEPLOY.md) is the
command-and-flag reference.

---

## Read this before anything else

**Do not try to deploy production from your laptop. The repo is built to stop you.**

Two gates refuse it, whichever way you come at it:

- `cdk deploy --context env=prod` stops with
  `CDK production context is GitLab CI only; use the protected deployment:production job`
- `npm run deploy:production` stops with `production deploy is GitLab CI only`

Both gates work by checking the `GITLAB_CI` environment variable, so they are a guard against
*accident*, not a lock — you could set that variable yourself and walk straight past them. **Don't.**
Everything the gate protects would be skipped with it: the reviewed configuration file, the check
that you are in the right account, the recorded diff, and the approval. You would have deployed
production with none of the evidence that makes it production. The real path is described in
[manual-cdk-deployment.md](manual-cdk-deployment.md) under "Human-approved production deployment"
and it needs GitLab set up first.

**What this guide gives you is a full, working, real deployment in a development account.** Same
two stacks, same code, same AWS services, real answers from real documents. It is how you prove the
system in a new account. It is not the production path, and you should not put company data in it.

So: use a throwaway or sandbox AWS account for this. Somewhere you would not mind deleting entirely.

---

## What you are about to build

Two groups of AWS resources ("stacks"):

| Stack | What it holds |
|---|---|
| `RagIngestionStack` | The document store, the thing that reads documents and turns them into something searchable, and the schedule that keeps it up to date |
| `RagRetrievalStack` | The `/query` web endpoint people ask questions through, plus the cost guard, the audit trail, and a small web console for testing |

The second one needs the first, so they are always deployed together, in that order. AWS works
that out for you as long as you name both.

Everything lands in **eu-west-1 (Ireland)**. The code refuses any other region.

---

## Before you start: the five things you need

Get these in hand before you type anything. Four of the five cannot be created by the deploy.

1. **The AWS account ID** — the 12-digit number of the account you are deploying into. You will
   check it twice.
2. **A way to log in from your terminal** — an AWS SSO profile, or exported access keys. If
   `aws sts get-caller-identity` works, you have this.
3. **Bedrock model access, switched on in that account** — this is a manual click in the AWS
   console and it is the most common reason a first deploy fails. Step 3 below covers it.
4. **Your own public IP address** — the `/query` endpoint is locked to a list of allowed addresses
   and starts closed. The helper script finds your IP for you, so you don't need to look it up.
5. **Node.js and Python 3 installed** on your machine, and `git`.

**What you will and will not get.** This guide stands up the whole system in your account and
proves the infrastructure builds, deploys and is reachable. It does **not** end with a `/query` that
answers questions, and that is a property of the system, not a mistake in the guide — see
"Why `/query` will not answer yet" below before you start, so the ending is not a surprise.

---

## Why `/query` will not answer yet

The system refuses to serve answers it cannot prove are fresh. That rule is deliberate and has no
operator override. It has a consequence for a brand-new account that is easy to hit and confusing
if nobody warns you:

- **Deploy with no document source configured** and the query Lambda refuses to start at all. It
  needs at least one source to enforce freshness against, gets none, and fails at cold start with
  `FRESHNESS_REQUIRED_SOURCES must name at least one source`. Every `/query` returns **502**.
- **Deploy with a source configured** and the Lambda starts, but no sync has run yet, so there is
  no freshness watermark. The gate reports `stale-or-unknown` and **refuses every question**. The
  sample corpus is also switched off in this mode, and a real sync needs real credentials.

There is no combination of the flags in this guide that produces a `/query` which answers. The
sample corpus is copied into the bucket, but nothing indexes it — indexing is started by a sync run,
and a sync run needs a real source.

**So the finish line for this guide is:** both stacks deployed, the endpoint reachable, and `/query`
returning a *well-formed refusal* rather than an answer. That is the fail-closed behaviour working
correctly. Getting real answers needs an approved document source and one completed sync — see
`docs/13_connecting_data_sources.md`, and get source-owner approval first.

This gap is recorded on the board as an open item; it is not something you can configure around.

---

## Part 1 — Prepare the account (you do this once)

### Step 1: Point your terminal at the right account

```bash
export AWS_PROFILE=<your-sso-profile>
export AWS_REGION=eu-west-1
export AWS_DEFAULT_REGION=eu-west-1

aws sts get-caller-identity
```

**Worked when:** you see a JSON blob with `"Account": "123456789012"`.

**Now stop and read that number.** Is it the account you meant? This is the single most expensive
mistake available to you, and it is very easy to make when you have more than one AWS profile. Do
not continue until the number matches.

**If it fails** with "Unable to locate credentials" or an expired-token error: log in again
(`aws sso login --profile <your-sso-profile>`), then re-run.

---

### Step 2: Install the project and check it's healthy

From the repository root:

```bash
npm ci
npm run check
```

`npm run check` compiles the code, lints it, runs the tests, and builds the AWS templates without
touching AWS. It takes a few minutes.

**Worked when:** it finishes with no red output and returns you to the prompt.

**If it fails:** stop. A failing check means the code is broken before AWS is even involved, and
deploying it will not go better. Nothing has been created yet, so there is nothing to clean up.

Then run the two Python suites. **These are not optional and `npm run check` does not include
them** — it runs no Python at all, so on its own it leaves the cross-language sidecar check and the
Python half of the retrieval-parameters contract untested:

```bash
cd ingestion && python3 -m unittest discover -s tests -t . && cd ..
cd eval       && python3 -m unittest discover -s tests -t . && cd ..
```

**Worked when:** both print `OK`.

---

### Step 3: Turn on Bedrock model access

**This is a manual step in the AWS console and there is no way around it.** AWS requires a human to
request access to each model, per account, per region.

1. Sign in to the AWS console **as the same account you checked in Step 1**.
2. Switch the region selector (top right) to **Europe (Ireland) eu-west-1**.
3. Go to **Amazon Bedrock** → **Model access** (left sidebar).
4. Enable access to **Claude Sonnet 4.5** and **Amazon Titan Text Embeddings V2**.
5. Access is usually granted in a minute or two. Refresh until it says granted.

**Sonnet 4.5 specifically.** The deploy helper looks up exactly that model and stops if it is not
there (`scripts/deploy-dev.sh`). Enabling a different Claude — Haiku, say — will let you pass this
step and then fail the next one. If you want a different model, pass `MODEL_ARN=<arn>` in Step 5
rather than hoping the lookup finds it.

Then confirm from the terminal that the account can actually see that exact model:

```bash
aws bedrock list-inference-profiles --region eu-west-1 \
  --query "inferenceProfileSummaries[?inferenceProfileId=='eu.anthropic.claude-sonnet-4-5-20250929-v1:0'].[inferenceProfileId,inferenceProfileArn]" \
  --output table
```

**Worked when:** you get one row back, with an ARN.

**If the table is empty:** model access is not granted yet, or you granted a different model. Go
back to the console and check. Do not continue — the deploy would succeed and the system would then
fail to answer anything, which is a much more confusing problem to debug.

---

### Step 4: Prepare the account for CDK ("bootstrap")

CDK needs a small staging area in the account before it can deploy anything. This is a one-time
setup per account and region.

```bash
npx cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1
```

Replace `<ACCOUNT_ID>` with the 12-digit number from Step 1.

**Worked when:** you see `✅  Environment aws://<ACCOUNT_ID>/eu-west-1 bootstrapped`.

**If it fails** with a permissions error: your login does not have enough rights in this account.
Bootstrapping creates IAM roles, so it needs administrator-level access. This is an account setup
problem, not a repo problem.

---

## Part 2 — Deploy

There is a helper script for exactly this situation. **Use it.** It exists because two settings
have to be passed on every single deploy, and forgetting either one quietly breaks the system:

- forget the model setting and the endpoint returns errors at first use;
- forget the address setting and the endpoint locks everyone out, including you.

The script reads the model setting live from AWS (so you never type it wrong) and detects your
public IP automatically.

!!! warning "Three settings are decided forever at first deploy"
    Most mistakes here are a redeploy away from fixed. These three are not. The vector index's
    **dimension**, **distance metric** and **non-filterable key set** are create-once: changing any
    of them replaces the index, which forces the Knowledge Base to be replaced, which then collides
    with the fixed KB name `rag-s3v-kb` and fails with a 409 ([D-22](decision-log.md#d-22)). You do
    not have to *set* any of them - the stack does - but it is worth one look before you commit,
    because the recovery is a destroy-and-recreate rather than an edit.

    Confirm the synthesized values are these (checked 2026-09-28):

    ```bash
    npx cdk synth RagIngestionStack --quiet >/dev/null && python3 -c "
    import json,pathlib
    r=json.loads(pathlib.Path('cdk.out/RagIngestionStack.template.json').read_text())['Resources']
    print(next(v['Properties'] for v in r.values() if v['Type']=='AWS::S3Vectors::Index'))"
    ```

    `Dimension 1024` (Titan Text Embeddings V2), `DataType float32`, `DistanceMetric cosine`, and
    `NonFilterableMetadataKeys` containing **`AMAZON_BEDROCK_TEXT`** and
    **`AMAZON_BEDROCK_METADATA`**. Those last two are the ones that matter: the Bedrock KB writes
    the chunk body and its own metadata into every vector, and if they are filterable they blow the
    2 KB filterable budget - 8 of 10 seed documents failed to index before this was fixed.
    `deprecated` is deliberately **absent** from that list, because retrieval filters on it.

### Step 5: Look before you leap

```bash
./scripts/deploy-dev.sh
```

With no arguments this **only previews** the changes. It creates nothing. This is deliberate.

**Worked when:** it prints your region, a model ARN, your IP with `/32` on the end, and then a long
list of resources it would create.

**Read that list before continuing.** Stop and investigate if you see:

- an account or region that is not the one you intended;
- a stack named `RagStack`, `RagDocsStack`, or `RagWebStack` — this guide deploys exactly two
  stacks, `RagIngestionStack` and `RagRetrievalStack`, and nothing else;
- anything being **replaced** or **destroyed** (on a first deploy in a new account there is nothing
  to replace, so this would mean you are not in the empty account you think you are).

**If it fails** with "could not read the ... inference-profile ARN": go back to Step 3, model access
is not on.

**If it fails** with "could not auto-detect your public IP": you are behind something blocking the
lookup. Find your IP another way and pass it in:
`ALLOWED_CIDRS=<your.ip.address>/32 ./scripts/deploy-dev.sh`

---

### Step 6: Actually deploy

```bash
./scripts/deploy-dev.sh --deploy
```

**Worth adding an email address.** The deploy creates alarms — API failures, ingestion failures, the
cost breaker tripping — but by default they have **nowhere to send anything**. Extra arguments are
passed straight through to CDK, so:

```bash
./scripts/deploy-dev.sh --deploy --context opsAlertEmail=you@example.com
```

AWS then emails you a subscription confirmation; the alarms stay silent until you click it. Without
this, a cost breaker can trip and you will not hear about it.

This takes roughly **15–30 minutes**, mostly waiting on AWS. It will pause and ask you to confirm
security-related changes — read them, then approve.

**Worked when:** both stacks report `CREATE_COMPLETE` and you see an `Outputs:` section at the end
containing a `QueryApiEndpoint` URL.

**If it fails part way:** AWS rolls the failed stack back on its own. Read the first error in the
output — not the last, the first; the rest are usually knock-on effects. Fix that, then re-run the
same command. Re-running is safe.

---

## Part 3 — Prove it actually works

A green deploy means AWS created the resources. It does **not** mean the system can answer a
question. Check that separately.

### Step 7: Find your endpoint

```bash
aws cloudformation describe-stacks --region eu-west-1 \
  --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey, 'QueryApiEndpoint')].OutputValue | [0]" \
  --output text
```

**Worked when:** you get a URL like
`https://abc123xyz.execute-api.eu-west-1.amazonaws.com/prod/`.

### Step 8: Run the smoke test

**Before you run it:** this test asks two real questions, and each one spends a unit of a daily
allowance that defaults to **ten**. So one run costs a fifth of the day. Re-run it a handful of
times while debugging and you will exhaust the day's allowance, after which `/query` returns 429 and
the smoke test fails in a way that looks exactly like a broken deployment. The script prints how
many it used. Read that number.

```bash
RAG_BASE_URL="<the URL from Step 7>" npm run smoke
```

**Worked when:** it reaches the endpoint and reports its checks. Expect the *grounded answer*
checks to FAIL, for the reason in "Why `/query` will not answer yet" — with no indexed corpus there
is nothing to ground an answer in. What this step proves is that the endpoint exists, your IP is
allowed through, and the service responds. A connection error or a 403 is a real problem; a refusal
is the system working.

**If you get 502 on every request:** the query Lambda is refusing to start. Almost always this is
the empty-source case above, not the model setting. Check the Lambda's CloudWatch logs for
`FRESHNESS_REQUIRED_SOURCES`.

**If you get 403:** your IP is not on the allow list. Your home IP may have changed since Step 6,
or you are on a different network or a VPN. Re-run `./scripts/deploy-dev.sh --deploy` from the
machine you will actually use.

**If you get 502:** the model setting is missing or wrong. This is what Step 3 prevents.

**If you get 429:** you have hit the daily query cap (see "What it costs" below). Expected
behaviour, not a fault.

### Step 9: Ask it a real question

Open the `QueryApiEndpoint` URL in a browser **from the same network** you deployed from. There is a
small query console there. Ask it something answerable from the sample documents.

**Worked when:** the console loads and your question comes back as an honest refusal rather than an
error page or an invented answer. With nothing indexed, a refusal is the correct result, and seeing
the system refuse rather than guess is the single most important property to observe — it is the
main safety behaviour. An answer with citations needs an indexed corpus, which this guide does not
set up.

---

## Part 4 — When something goes wrong

| What you see | What it means | What to do |
|---|---|---|
| `Unable to resolve AWS account` | No usable credentials | Re-run Step 1; log in again |
| `Environment ... has not been bootstrapped` | Step 4 was skipped or ran against another account | Re-run Step 4 with the right account ID |
| Deploy fails on a Bedrock resource | Model access not granted | Step 3, then re-run the deploy |
| Every `/query` returns 502 | Usually no document source configured, so the query Lambda refuses to start (see "Why `/query` will not answer yet"). Less often, a missing model setting | Read the Lambda's logs. `FRESHNESS_REQUIRED_SOURCES` = the first; `MODEL_ARN` = the second. Always deploy via `./scripts/deploy-dev.sh`, never bare `cdk deploy` |
| `/query` returns 403 from your own machine | Your IP is not allowed, or it changed | Re-run the deploy from the machine you will use |
| `/query` returns 429 | Daily agentic-query cap reached | Expected. Wait for the next UTC day, or raise the cap deliberately |
| Answers say the data is stale or refuse everything | The freshness guard has tripped | Correct — it fails closed rather than serving old data. See `docs/RUNBOOK.md` |
| A deploy would replace a data-bearing resource | You are not in the account you think you are | **Stop.** Re-check Step 1 |

**The general rule: stop rather than press on.** An AWS account is easy to create things in and
painful to clean up. If the account, the region, the stack list, or the diff is not what you
expected, the cheapest moment to stop is before you type `--deploy`.

---

## What it costs, and how to stop it costing

This deploys real, billable AWS resources. Three guards are built in:

1. **A daily spend budget** — 50 USD/day, scoped to this project's resources.
2. **A daily query cap** — 10 *agentic* queries (the expensive lane) per UTC day by default, then
   that lane returns 429. Cheap exact-match lookups keep working; only the costly path is capped.
3. **A kill switch** — trips automatically if the budget alarm fires. Like the cap, it closes the
   **agentic lane only**; exact-match lookups keep answering. It is a spend brake, not an off switch.

**One important catch on the budget.** It only works once you activate the `project` cost-allocation
tag in the AWS Billing console (**Billing → Cost allocation tags → User-defined**). Until you do,
the budget matches no spend and **silently protects nothing**. Activation is not retroactive and can
take up to 24 hours to take effect. Do this after your first deploy, once tagged resources exist.

**The query cap works immediately and does not depend on the tag.** The kill switch is two things
and only one of them does: engaging it **by hand** always works (it is a conditional write on this
project's own DynamoDB table), but the **automatic** trip described in guard 3 comes from the budget
alarm — so until the tag is active, nothing will trip it for you. Until then, treat the kill switch
as a manual control. The command is in `RUNBOOK.md` under *Emergency stop*; it is one
`aws dynamodb put-item` and it takes effect on the next query.

### Turning it off when you're done

```bash
npx cdk destroy RagIngestionStack RagRetrievalStack --context env=dev
```

**This will probably fail the first time, and that is expected.** The document bucket empties
itself, but the **vector bucket does not** — AWS only deletes a vector bucket when it is empty, and
once you have indexed anything it is not. `RagIngestionStack` then stops at `DELETE_FAILED`.

When that happens, empty it by deleting the index inside it, then re-run the destroy:

```bash
# find the vector bucket
aws s3vectors list-vector-buckets --region eu-west-1

# list what's inside it, then delete the index
aws s3vectors list-indexes --region eu-west-1 --vector-bucket-name <BUCKET_NAME>
aws s3vectors delete-index --region eu-west-1 \
  --vector-bucket-name <BUCKET_NAME> --index-name <INDEX_NAME>

# now the destroy can finish
npx cdk destroy RagIngestionStack RagRetrievalStack --context env=dev
```

Afterwards, check S3 and CloudFormation in the console and confirm nothing is left. Anything still
standing is still billing. If a stack is stuck, its Events tab names the resource that blocked it.

Never run `cdk destroy` against anything holding real data. `RETAIN` is not a backup.

---

## What this guide deliberately does not do

- **It does not connect GitLab, Confluence, or Jira, and therefore does not produce answers.** The
  sample corpus lands in the bucket but is never indexed, and the freshness gate refuses to serve
  without a completed sync. Connecting real sources needs source-owner approval first — see
  `docs/13_connecting_data_sources.md`.
- **It does not deploy production.** See the top of this page.
- **It does not turn on scheduled ingestion against real sources.** Don't, until you have approval
  and real credentials in Secrets Manager.
- **It does not deploy the legacy `RagStack`.** Name only the two target stacks. Never use `--all`
  in a new account.
- **It does not make the system ready for real users.** A green deploy is not a launch decision.
  The launch checks are listed under "Required post-deployment proof" in
  [manual-cdk-deployment.md](manual-cdk-deployment.md).

---

## One-page summary

```bash
# once per account
export AWS_PROFILE=<profile> AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
aws sts get-caller-identity          # CHECK THE ACCOUNT NUMBER
npm ci && npm run check
# → console: Bedrock → Model access → enable Claude SONNET 4.5 + Titan Embeddings V2, in eu-west-1
npx cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1

# every deploy
./scripts/deploy-dev.sh              # preview only, read it
./scripts/deploy-dev.sh --deploy --context opsAlertEmail=you@example.com   # ~15-30 min

# prove it
aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text
RAG_BASE_URL="<that url>" npm run smoke   # costs 2 of the day's 10 agentic queries
# Expect the grounded-answer checks to FAIL: nothing is indexed yet. Reachability is what this proves.
# Once a real corpus IS indexed, set RAG_SMOKE_GROUNDED_Q to a question it answers - the default asks about
# the dev sample corpus, which a production deploy never contains.

# tear down (expect DELETE_FAILED the first time: empty the vector bucket, then re-run)
npx cdk destroy RagIngestionStack RagRetrievalStack --context env=dev
```
