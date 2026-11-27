# eval/ - answer and refusal regression harness

A regression signal over `../sample-corpus/` and the Confluence sample pages in `../sample-confluence/` (D-179), not a release gate: the cases and bars are not calibrated (ADR-0002).
Every case goes through the deployed `/query`, so the scores describe what users get (D-83).
Rules: see the root AGENTS.md.

## What lives here
- `golden_set.json` - the starter cases by category. `bars.json` - per-category bars (placeholders, ADR-0002).
- `live-runner.mjs` - `/query` per case, then the audit record by `traceId` from CloudWatch Logs (D-76).
  Each case uses 1 unit of the daily cap. `run_live_eval.mjs` is its CLI. It holds the 1 copy of
  `parseBaseUrl`, `REQUEST_TIMEOUT_MS`, `diagnose` and `citesSource` (a path-boundary suffix match);
  `../scripts/smoke.mjs` and `../scripts/retrieval-ab.ts` import them, and `scoring.py` `citation_hit` follows the same rule.
- `score.py` and `scoring.py` - the offline scorer and gate over an observations document. Exit 0 at bar,
  1 below bar, 2 inconclusive.
- `builtin_judges.py` and `aws_judges.py` - the opt-in answer-quality judge (D-155): per answered case, the 4
  AgentCore Evaluations built-in judges through `Evaluate`, on 3 spans that `aws_judges.py` builds. Faithfulness
  gates a case (0.75 or lower fails). Correctness (with the expected answer) and relevance are reported and gate
  only where `bars.json` has a `judge` bar. The Refusal label is information only: the exact `refused` check is the
  refusal gate. Our own LLM judge and the 2-judge trial are gone.
- `draft_golden_set.py` - the golden-set drafting assistant (D-172, ticket 79). A model drafts candidate cases
  from a local corpus folder, a second call critiques each one, and the script writes them to a separate file
  marked `Status: draft, not approved`. It refuses to write `golden-set-draft.md` or `golden_set.json`.
  Offline: it never runs on the answer path.
- `fixtures/` - small inputs for the scorer tests and the CI `eval-gate` job. Not owner inputs.
- `general-use-gate.mjs` - validates a general-use evidence record (ADR-0002); it fails closed.
  `validate-general-use-gate.mjs` is its CLI; `general-use-gate.example.json` must stay invalid.
- `../infra/lambdas/eval-runner` - the opt-in scheduled run (context `evalSchedule`, off by default, D-83).
- `../scripts/retrieval-ab.ts` - the offline retrieval A/B, semantic against hybrid (D-180). For each golden case with an
  `expectSource`, it runs both retrievers of the query Lambda and reports recall@1, @5 and @12 per category. It calls
  `Retrieve`, `InvokeModel` and `QueryVectors` only, not `/query`, so it uses no daily-cap units. It does not judge answers.

## Entry points
- `pnpm run eval:live` (needs `RAG_BASE_URL`; `RAG_AUDIT_LOG_GROUP` adds the audit record).
- `python3 eval/score.py --observations run.json [--judge agentcore]` (or env `EVAL_JUDGE=agentcore`; needs boto3 and
  `bedrock-agentcore:Evaluate`).
- `pnpm run eval:gate:validate <record.json>`.
- Retrieval A/B (dev, by hand): `KNOWLEDGE_BASE_ID=... VECTOR_INDEX_ARN=... EMBEDDING_MODEL_ARN=... pnpm exec tsx scripts/retrieval-ab.ts [report.md]`.
- `python3 eval/draft_golden_set.py` (needs boto3, env `DRAFT_MODEL_ARN`, and `bedrock:InvokeModel` on that profile and its models).
  See "Drafting golden-set candidates" below.

## Drafting golden-set candidates (D-172)
The model is configuration (rule 2). Set `DRAFT_MODEL_ARN` to an `eu.` inference profile; the script refuses
any other value (rule 1). Use the `eu.` Haiku 4.5 profile (owner decision, 2026-11-26: cheap enough at about 0.004 USD a page, better drafts than Claude 3 Haiku): list
the profiles with `aws bedrock list-inference-profiles --region eu-west-1`. Run from the repo root:
```bash
DRAFT_MODEL_ARN=<eu. Haiku inference profile ARN> python3 eval/draft_golden_set.py \
  --corpus sample-corpus --pairs 5 --seed 0
```
- Input: the `*.md` pages of a local folder (`--corpus`, default `sample-corpus/`). The source path is the
  path from the corpus root, like `expectSource`. The script skips the metadata files (`*.metadata.json`), the root
  `README.md` (it describes the sample corpus, not employee knowledge) and deprecated pages.
- Candidates: per page 1 factual case, plus 1 exact-identifier case when the page declares an identifier.
  `--pairs N` (default 5) random page pairs give 1 comparison or multi-part case each. `--pages N` caps the
  pages for a real corpus. `--seed` makes the sample repeatable.
- Output: `.scratch/architecture-review-2026-11/golden-set-candidates.md` (`--out`), keeps first, drops last,
  each with the critique's 1-line reason. The run prints the unparseable replies (skipped, no retry) and the
  input and output tokens.

Owner approval:
1. Drafts are seeds, not cases. The owner reads each candidate and approves, edits or removes it.
2. Only an approved case enters `golden_set.json`. A person adds it by hand; the script never does.
   The case owner of its category approves it (`golden-set-draft.md`, section 1).
3. Synthetic cases never replace harvested real questions. `general-use-gate.mjs` requires
   `caseSet.kind === 'harvested-real-queries'`; a set of drafted cases is not that. Use drafts to seed
   the set and to add multi-part and comparison cases; real questions stay the base.

## Tests that pin the rules
- `tests/test_scoring.py`, `tests/test_score_cli.py`, `tests/test_builtin_judges.py`, `tests/test_aws_judges.py` (fake client, no AWS).
- `tests/test_draft_golden_set.py` - the drafting assistant with a fake Converse client: the `eu.` guard, the
  protected output paths, the prompts, the strict JSON parser and malformed replies.
  Run: `cd eval && python3 -m unittest discover -s tests -t .`
- `tests/general-use-gate.test.mjs` - the gate fails closed (`pnpm run eval:gate:test`, part of `pnpm run check`).
- `../tests/live-eval-script.test.ts` - the live runner against a stub API.
- `../tests/golden-set-corpus.test.ts` - every golden-set case still hits the seeded corpus, and its seeded metadata `url` matches with `citesSource` (D-179).
- `../tests/retrieval-ab.test.ts` - the A/B script's rank and recall summary (D-180).

## Gotchas
- A live run spends real model calls and the org-wide daily cap. A 429 is the cap, the kill switch or the stage
  throttle (body `kind` `request/rate-limited`, D-143), not a regression; the runner names which from the `kind`.
- In API protection mode `secret-header` the runner sends no header and gets 403 (ADR-0020). Run it against a `none` deployment.
- Correctness and relevance gate only where `bars.json` has a `judge` bar; none is set (owner input, ticket 13).
- Without `--judge` the scorer needs no AWS and no boto3 (the CI `eval-gate` job relies on it). A judge error makes the run inconclusive (exit 2).
