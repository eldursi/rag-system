# Eval harness (`eval/`) — ticket #15 scaffold

The org-wide **launch gate** (ADR-0002): a categorized golden set scored against a live Knowledge
Base, with per-category accuracy bars enforced as a CI regression gate. **This is a scaffold** — it
runs today and gates, but the golden set and bars are starters that must be expanded/calibrated with
the real launch corpus and a named owner before they gate a real launch.

## What it scores (today, deterministic — no LLM judge needed)
- **Retrieval accuracy** — does the expected source doc appear in the top-k `Retrieve` results?
- **Refusal correctness (R1)** — does an out-of-corpus query refuse (our `refused` flag) rather than answer?

## What's deferred to the judge layer (ADR-0002, needs model access)
- **Answer faithfulness/quality** — the case schema carries `expectAnswerContains` hooks, but judging
  the synthesized answer needs an LLM-as-judge. Not in this deterministic scaffold.
- **Refusal nuance** — the binary `refused` flag misses "answered with an inline *I don't have that*",
  which a judge would score as a correct decline. So the deterministic refusal score is a rough lower
  bound, not the final measure.

## Files
- `golden_set.json` — categorized cases (factual / exact-identifier / multi-hop / refusal) over
  `sample-corpus/`. **Starter** — expand to ~100–150 real-corpus cases with an owner.
- `bars.json` — per-category minimum accuracy. **Placeholders** — calibrate against measured baselines.
- `scoring.py` — pure scoring logic (unit-tested, zero AWS).
- `run_eval.py` — the live runner (boto3): `Retrieve` for retrieval cases, query-Lambda invoke for
  refusal cases; exits non-zero if any category is below its bar (the CI gate).
- `tests/` — `scoring` unit tests (stdlib unittest, zero AWS).

## Run
```bash
# unit tests (no AWS)
cd eval && python3 -m unittest discover -s tests -t .

# live gate (needs AWS creds + boto3); --query-fn enables refusal cases
python3 eval/run_eval.py --kb-id <KB_ID> --region eu-west-1 \
  --query-fn <queryLambdaName> --top-k 5
```

## First live run (2026-06-23, against the deployed KB) — the scaffold works and gates
- Retrieval: **factual 2/2, exact-identifier 3/3, multi-hop 2/2** (100%). The corpus retrieves the
  right docs across categories.
- Refusal: **1/2** → **LAUNCH GATE FAILED** (exit 1), correctly. Finding: refusal is
  **non-deterministic** on borderline queries (the same query refused in one run, answered with a
  safe inline decline in another). This is a real calibration item (threshold + judge), and the gate
  catching it is the harness doing its job — *do not* lower the bar to make it pass.

## Still needed before this gates a real launch (needs you)
- A real, owner-curated golden set over the launch corpus (D1/D2).
- Calibrated per-category bars from measured baselines (D1).
- The LLM-judge answer-quality layer (ADR-0002).
- Wire `run_eval.py` into CI as a blocking job once the above are real.
