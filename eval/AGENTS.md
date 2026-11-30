# eval/ - answer and refusal regression harness

A regression signal over `../sample-corpus/` and the Confluence sample pages in `../sample-confluence/`, not a
release gate: the cases and bars are placeholders (ADR-0002). Every case goes through the deployed `/query`, so the
scores describe what users get (D-83). Rules: see the root AGENTS.md.

## What it scores
- **Citation recall**: does the answer cite the expected source document?
- **Refusal correctness**: does an out-of-corpus query refuse (our `refused` flag)? The flag misses an inline
  "I don't have that" answer, so the refusal score is a lower bound.
- **AgentCore judges** (optional, `--judge agentcore`, D-155): 4 built-in judges per answered case.
  Faithfulness gates the case (0.75 or lower fails). Correctness (against `expectAnswerContains`) and relevance are
  reported per case and per category, and gate only where `bars.json` has a `judge` bar, for example
  `"judge": {"correctness": 0.8, "relevance": 0.8}`. None is set: bars are owner inputs (ticket 88). The Refusal
  label is information only.

The runner reads each request's audit record by `traceId` from CloudWatch Logs (needs IAM credentials). The record
holds the retrieval trace, which the public API never returns (D-76).

## What lives here
- `golden_set.json`: the starter cases by category (28 today). `bars.json`: per-category bars (placeholders).
- `live-runner.mjs`: `/query` per case, then the audit record by `traceId`. Each case uses 1 unit of the daily cap.
  `run_live_eval.mjs` is its CLI. It holds the 1 copy of `parseBaseUrl`, `REQUEST_TIMEOUT_MS`, `diagnose` and
  `citesSource` (a path-boundary suffix match); `../scripts/smoke.mjs` and `../scripts/retrieval-ab.ts` import them,
  and `scoring.py` `citation_hit` follows the same rule.
- `score.py` and `scoring.py`: the offline scorer and gate over an observations document. Exit 0 at bar, 1 below
  bar, 2 inconclusive.
- `builtin_judges.py` and `aws_judges.py`: the opt-in judge. `aws_judges.py` builds 3 spans per case (question and
  answer, the passages as a tool call, the model call); `builtin_judges.py` sends them to `Evaluate`. The pipeline
  is not an agent, so these spans are hand-built; AWS shows no example of that, but `Evaluate` scores them.
- `draft_golden_set.py`: the golden-set drafting assistant (D-172). Offline; it never runs on the answer path.
- `fixtures/`: small inputs for the scorer tests and the CI `eval-gate` job. Not owner inputs.
- `../infra/lambdas/eval-runner`: the opt-in scheduled run (context `evalSchedule`, off by default, D-83). Cases run
  one after another, each up to 35 seconds, and the Lambda limit is 15 minutes: about 25 cases fit in the worst
  case. Run a larger set from a laptop with `run_live_eval.mjs`.
- `../scripts/retrieval-ab.ts`: the offline retrieval A/B, semantic against hybrid (D-180). For each golden case with
  an `expectSource`, it reports recall@1, @5 and @12 per category. It calls `Retrieve`, `InvokeModel` and
  `QueryVectors` only, not `/query`, so it uses no daily-cap units. It does not judge answers.

## Entry points
- `pnpm run eval:live` (needs `RAG_BASE_URL`; `RAG_AUDIT_LOG_GROUP` adds the audit record). Example:
  `RAG_BASE_URL=".../prod/" RAG_AUDIT_LOG_GROUP=/rag/audit-retrieval EVAL_OBSERVATIONS_OUT=run.json pnpm run eval:live`.
  The audit read needs `logs:FilterLogEvents` on that log group.
- `python3 eval/score.py --observations run.json [--judge agentcore]` (or env `EVAL_JUDGE=agentcore`; needs boto3 and
  `bedrock-agentcore:Evaluate`). Each answered case makes 4 `Evaluate` calls, and the question, answer and passages
  go to AgentCore in eu-west-1.
- Retrieval A/B (dev, by hand): `KNOWLEDGE_BASE_ID=... VECTOR_INDEX_ARN=... EMBEDDING_MODEL_ARN=... pnpm exec tsx scripts/retrieval-ab.ts [report.md]`.
- `python3 eval/draft_golden_set.py` (needs boto3, env `DRAFT_MODEL_ARN`, and `bedrock:InvokeModel` on that profile
  and its models). See the next section.

## Drafting golden-set candidates (D-172)
The model is configuration (rule 2). Set `DRAFT_MODEL_ARN` to an `eu.` inference profile; the script refuses any
other value (rule 1). The owner chose the `eu.` Haiku 4.5 profile (about 0.004 USD a page). List the profiles with
`aws bedrock list-inference-profiles --region eu-west-1`. Run from the repo root:
```bash
DRAFT_MODEL_ARN=<eu. Haiku inference profile ARN> python3 eval/draft_golden_set.py \
  --corpus sample-corpus --pairs 5 --seed 0
```
- Input: the `*.md` pages of a local folder (`--corpus`, default `sample-corpus/`). The source path is the path from
  the corpus root, like `expectSource`. The script skips `*.metadata.json`, the root `README.md` and deprecated pages.
- Candidates: per page 1 factual case, plus 1 exact-identifier case when the page declares an identifier. `--pairs N`
  (default 5) random page pairs give 1 comparison or multi-part case each. `--pages N` caps the pages for a real
  corpus. `--seed` makes the sample repeatable.
- Output: a draft file (`--out`) marked `Status: draft, not approved`, with the critique's 1-line reason for each
  candidate. The script refuses to write `golden-set-draft.md` or `golden_set.json`. It prints the unparseable replies
  (skipped, no retry) and the token counts.
- Approval: drafts are seeds. The owner reads each one and approves, edits or removes it. A person adds an approved case
  to `golden_set.json` by hand. Synthetic cases never replace harvested real questions.

## Tests that pin the rules
- `tests/test_scoring.py`, `tests/test_score_cli.py`, `tests/test_builtin_judges.py`, `tests/test_aws_judges.py`
  (fake client, no AWS) and `tests/test_draft_golden_set.py` (fake Converse client). Run:
  `cd eval && python3 -m unittest discover -s tests -t .`
- `../tests/live-eval-script.test.ts`: the live runner against a stub API.
- `../tests/golden-set-corpus.test.ts`: every golden-set case still hits the seeded corpus, and its seeded metadata
  `url` matches with `citesSource` (D-179).
- `../tests/retrieval-ab.test.ts`: the A/B script's rank and recall summary (D-180).

## Gotchas
- A live run spends real model calls and the org-wide daily cap. A 429 is the cap, the Spend stop or the stage
  throttle (body `kind` `request/rate-limited`, D-143), not a regression; the runner names which from the `kind`.
- In API protection mode `secret-header` the runner sends no header and gets 403 (ADR-0020). Run it against a `none` deployment.
- The `exact-identifier` label does not measure the exact lookup alone: a case can pass through the semantic fallback.
  Read the overall rate until the owner curates the set (ticket 88).
- Without `--judge` the scorer needs no AWS and no boto3 (the CI `eval-gate` job relies on it). A judge error makes the run inconclusive (exit 2).
