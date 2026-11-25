# eval/ - answer and refusal regression harness

A regression signal over `../sample-corpus/`, not a release gate: the cases and bars are not calibrated (ADR-0002).
Every case goes through the deployed `/query`, so the scores describe what users get (D-83).
Rules: see the root AGENTS.md.

## What lives here
- `golden_set.json` - the starter cases by category. `bars.json` - per-category bars (placeholders, ADR-0002).
- `live-runner.mjs` - `/query` per case, then the audit record by `traceId` from CloudWatch Logs (D-76).
  Each case uses 1 unit of the daily cap. `run_live_eval.mjs` is its CLI.
- `score.py` and `scoring.py` - the offline scorer and gate over an observations document. Exit 0 at bar,
  1 below bar, 2 inconclusive.
- `builtin_judges.py` and `aws_judges.py` - the opt-in answer-quality judge (D-155): per answered case, the 4
  AgentCore Evaluations built-in judges through `Evaluate`, on 3 spans that `aws_judges.py` builds. Faithfulness
  gates a case (0.75 or lower fails). Correctness (with the expected answer) and relevance are reported and gate
  only where `bars.json` has a `judge` bar. The Refusal label is information only: the exact `refused` check is the
  refusal gate. Our own LLM judge and the 2-judge trial are gone.
- `fixtures/` - small inputs for the scorer tests and the CI `eval-gate` job. Not owner inputs.
- `general-use-gate.mjs` - validates a general-use evidence record (ADR-0002); it fails closed.
  `validate-general-use-gate.mjs` is its CLI; `general-use-gate.example.json` must stay invalid.
- `../infra/lambdas/eval-runner` - the opt-in scheduled run (context `evalSchedule`, off by default, D-83).

## Entry points
- `pnpm run eval:live` (needs `RAG_BASE_URL`; `RAG_AUDIT_LOG_GROUP` adds the audit record).
- `python3 eval/score.py --observations run.json [--judge agentcore]` (or env `EVAL_JUDGE=agentcore`; needs boto3 and
  `bedrock-agentcore:Evaluate`).
- `pnpm run eval:gate:validate <record.json>`.

## Tests that pin the rules
- `tests/test_scoring.py`, `tests/test_score_cli.py`, `tests/test_builtin_judges.py`, `tests/test_aws_judges.py` (fake client, no AWS).
  Run: `cd eval && python3 -m unittest discover -s tests -t .`
- `tests/general-use-gate.test.mjs` - the gate fails closed (`pnpm run eval:gate:test`, part of `pnpm run check`).
- `../tests/live-eval-script.test.ts` - the live runner against a stub API.
- `../tests/golden-set-corpus.test.ts` - every golden-set case still hits the seeded corpus.

## Gotchas
- A live run spends real model calls and the org-wide daily cap; a 429 is the cap, not a regression.
- In API protection mode `secret-header` the runner sends no header and gets 403 (ADR-0020). Run it against a `none` deployment.
- Correctness and relevance gate only where `bars.json` has a `judge` bar; none is set (owner input, ticket 13).
- Without `--judge` the scorer needs no AWS and no boto3 (the CI `eval-gate` job relies on it). A judge error makes the run inconclusive (exit 2).
