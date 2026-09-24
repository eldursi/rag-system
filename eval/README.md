# Eval harness (`eval/`) - deterministic regression + P8b evidence gate

The starter runners here are **not** an endorsed-general-use release gate. They score sample-corpus
retrieval/refusal behavior and preserve useful regression mechanics, but their cases and bars are
not calibrated real-query evidence. ADR-0002 allows an experimental trial before P8b; promotion
from that trial requires a calibrated LLM judge, human-label evidence, approved category bars,
harvested regressions and an explicit owner decision.

## What it scores (today, deterministic - no LLM judge needed)
- **Retrieval accuracy** - does the expected source doc appear in the top-k `Retrieve` results?
- **Refusal correctness (R1)** - does an out-of-corpus query refuse (our `refused` flag) rather than answer?

## What's deferred to the judge layer (ADR-0002, needs model access)
- **Answer faithfulness/quality** - the case schema carries `expectAnswerContains` hooks, but judging
  the synthesized answer needs an LLM-as-judge. Not in this deterministic scaffold.
- **Refusal nuance** - the binary `refused` flag misses "answered with an inline *I don't have that*",
  which a judge would score as a correct decline. So the deterministic refusal score is a rough lower
  bound, not the final measure.

## Files
- `golden_set.json` - categorized cases (factual / exact-identifier / multi-hop / refusal) over
  `sample-corpus/`. **Starter** - expand to ~100–150 real-corpus cases with an owner.
- `bars.json` - per-category minimum accuracy. **Placeholders** - calibrate against measured baselines.
- `scoring.py` - pure scoring logic (unit-tested, zero AWS).
- `run_eval.py` - the live runner (boto3): `Retrieve` for retrieval cases, query-Lambda invoke for
  refusal cases; exits non-zero if any category is below its starter bar (a diagnostic only until
  P8b evidence/configuration exists).
- `tests/` - `scoring` unit tests (stdlib unittest, zero AWS).
- `general-use-gate.mjs` - small fail-closed validator for the P8b evidence record. It validates
  references and retention declarations; it does **not** claim the referenced judge or human work
  happened.
- `general-use-gate.example.json` - intentionally invalid placeholder template. It must fail until
  controlled, non-placeholder evidence is supplied after the trial.

## Run
```bash
# unit tests (no AWS)
cd eval && python3 -m unittest discover -s tests -t .

# live gate (needs AWS creds + boto3); --query-fn enables refusal cases
# --backend is required: the two engines take different requests, and the wrong one
# silently scores a different system than the one users hit.
python3 eval/run_eval.py --kb-id <KB_ID> --backend s3-vectors --region eu-west-1 \
  --query-fn <queryLambdaName>
# --top-k overrides retrieval breadth; omit it to use the serving path's own value.

# P8b only: this test protects the fail-closed evidence-record contract.
npm run eval:gate:test

# P8b only: validate a controlled approved record. The checked-in example must fail.
npm run eval:gate:validate -- /secure/path/general-use-gate.json
```

## P8b promotion record

Keep raw employee questions out of this repository. A controlled promotion record supplies only
references and a case-set SHA-256, and `eval:gate:validate` requires all of the following before it
can return success:

- harvested real-query case-set reference, its hash, and raw-query retention at or below 30 days;
- explicit policy for any separately retained derived regression dataset;
- human-label, judge-calibration and judge-method evidence records;
- numeric bars for answer usefulness, citation support, refusal behavior and Exact Match quality;
- observed experimental-operation evidence, harvested regression-set/CI-job evidence, and the
  owner’s explicit `go` record.

The validator is intentionally structural: it prevents missing evidence from being represented as a
green gate, but reviewers must inspect the referenced controlled evidence and actual GitLab CI run.
The placeholder file stays rejected and is not a gate configuration.

## Historical starter run (2026-06-23, against the deployed KB)
- Retrieval: **factual 2/2, exact-identifier 3/3, multi-hop 2/2** (100%). The corpus retrieves the
  right docs across categories.
- Refusal: **1/2** → **LAUNCH GATE FAILED** (exit 1), correctly. Finding: refusal is
  **non-deterministic** on borderline queries (the same query refused in one run, answered with a
  safe inline decline in another). This is a real calibration item (threshold + judge), and the gate
  catching it is the harness doing its job - *do not* lower the bar to make it pass.

## Still needed before this can help gate general use

- A source-owner-approved harvested real-query regression set over the trial corpus (not an
  invented starter set), retained under the explicit P8b policy.
- Calibrated numeric bars and a human-reviewed LLM-judge protocol.
- Controlled evidence records that satisfy `general-use-gate.mjs` and an actual GitLab CI run that
  invokes the approved regression check. The local validator test alone is not that run.
