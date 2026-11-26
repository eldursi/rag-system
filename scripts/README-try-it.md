# Try it yourself: `scripts/try-it.sh`

`try-it.sh` is a wizard: a script that walks you through a test, 1 step at a time.
It tests the rag-system that runs in the dev AWS account (account `284455008985`, Region `eu-west-1`).
Each step says what it will do in 1 sentence. Then it runs, shows the important lines and says PASS or FAIL with the reason.
At the end it prints a summary table and the number of questions it spent.

## Before you start

- Sign in to the dev account with the AWS CLI. The wizard stops at once if you are signed in to another account.
- You need `aws`, `curl` and `python3`. Stage 7 also needs the Bruno command line tool, `bru`.
- Stage 9 (the pause) also needs `pnpm install --frozen-lockfile` in the repo.

## How to run it

From the repo root:

```bash
AWS_PROFILE=<your dev profile> ./scripts/try-it.sh
```

The wizard waits for Enter after each stage. Stop at any time with Ctrl-C.

To run it without stops, add `--yes`. It then uses the suggested questions and answers No to both optional stages.

```bash
AWS_PROFILE=<your dev profile> ./scripts/try-it.sh --yes
```

## Questions cost money

Each call to `POST /query` is 1 question. The whole organisation can ask 40 questions per day (the daily cap) only when the operator set `--context dailyCap=40` by hand when deploying. The default is 10 (`DEFAULT_DAILY_CAP`, D-173); the script assumes 40.
After the cap, the API answers 429 until midnight UTC. A normal run spends 8 questions: 4 in stages 3 to 5 and 4 in the Bruno run.
Stage 9 adds 2 more calls if you choose it.

## What each PASS means

| Stage | What it does | PASS means |
| --- | --- | --- |
| 1 | Checks who you are signed in as and finds the API address (the `QueryApiEndpoint` output of `RagRetrievalStack`). | You are in account `284455008985`, and the API address exists. |
| 2 | Calls `GET /`, the health page. | The API is up: HTTP 200. |
| 3 | Asks a question about the docs. You can type your own. | HTTP 200, the API answered (`refused: false`) and cited at least 1 document. It also shows `index.stale`: `true` means the docs have not been refreshed for a while. |
| 4 | Asks "What is the capital of France?". The docs cannot answer this. | HTTP 200, `refused: true` and 0 citations. A refusal is the safe result when the docs do not hold the answer. |
| 5 | Sends 1 question twice with the same idempotency key (a label you choose, which ties a request to its audit record). It reads the daily counter in the cost table after each call. | Both calls got HTTP 200, and the counter moved the way the code says. The API does not remove duplicates: each call spends 1 question, even with the same key. |
| 6 | Reads the audit log (`/rag/audit-retrieval`, the record kept of every question) for the questions of stages 3 and 4. | Both records exist. It shows each record's `traceId`, `citedUris` and a short summary of `retrievalTrace` (the passages the search found). |
| 7 | Runs the Bruno collection (`bru run --env dev`, see `bruno/README.md`). | All requests passed. The run spends 4 questions. |
| 8 | Lists every alarm whose name starts with `Rag`, with its state. | The alarms exist. The table shows which alarms fire (`ALARM`). `docs/RUNBOOK.md` says what each alarm means. |
| 9 | Optional, asks y/N first. Sets the urgent withdrawal pause (an operator switch that stops all answers), asks 1 question, lifts the pause and asks again. | The question got 503 `freshness/paused` while paused and 200 after. The wizard does nothing if someone else already set a pause. If you stop the wizard while its pause is set, it lifts the pause on exit. |
| 10 | Optional, asks y/N first. Starts 1 ExportAll run (the sync that copies the docs into S3; it then starts IngestAll, which indexes them) and checks it every 10 seconds for up to 3 minutes. | ExportAll ended `SUCCEEDED`. The wizard prints the list of states the run went through. On a failure it also prints the error. |

## Changes it makes

Stages 1 to 8 only read from AWS, apart from the questions they spend.
Stage 9 writes the pause item in the freshness table with the commands in `docs/RUNBOOK.md` ("Urgent withdrawal pause").
Stage 10 starts 1 ExportAll run, which starts 1 IngestAll run.
The wizard never prints a secret.
