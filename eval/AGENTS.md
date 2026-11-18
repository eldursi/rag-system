# eval/ - retrieval and refusal regression harness

A regression signal over `../sample-corpus/`, not a release gate: the cases and bars are not calibrated (ADR-0002).
Rules: see the root AGENTS.md.

## What lives here
- `golden_set.json` - the starter cases by category. `bars.json` - per-category bars (placeholders, ADR-0002).
- `scoring.py` - pure scoring, no AWS. `run_eval.py` - Retrieve-only run against a KB (boto3).
- `run_live_eval.mjs` - end-to-end run against a deployed `/query`. Each case uses 1 unit of the daily cap.
- `general-use-gate.mjs` - validates a general-use evidence record (ADR-0002); it fails closed.
  `validate-general-use-gate.mjs` is its CLI; `general-use-gate.example.json` must stay invalid.

## Entry points
- `pnpm run eval:live` (needs `RAG_BASE_URL`), `pnpm run eval:gate:validate <record.json>`.
- `python3 eval/run_eval.py --kb-id <KB_ID> --backend s3-vectors` (AWS credentials needed).

## Seams
- Retrieval parameters come from `../contracts/retrieval-parameters.contract.json`; the serving adapter
  is tested against the same file. Read them from there; never copy them.
- `--backend` has no default, because the 2 engines take different requests (same reason as D-33).

## Tests that pin the rules
- `tests/test_scoring.py` - scoring. Run: `cd eval && python3 -m unittest discover -s tests -t .`
- `tests/general-use-gate.test.mjs` - the gate fails closed (`pnpm run eval:gate:test`, part of `pnpm run check`).
- `../tests/live-eval-script.test.ts` - the live runner against a stub API.
- `../tests/golden-set-corpus.test.ts` - every golden-set case still hits the seeded corpus.

## Gotchas
- A live run spends real model calls and the org-wide daily cap; a 429 is the cap, not a regression.
- An LLM judge here needs an ADR first (ADR-0002).
