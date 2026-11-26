# Eval harness (`eval/`) - deterministic regression + P8b evidence gate

The starter runners here are **not** an endorsed-general-use release gate. They score sample-corpus
retrieval/refusal behavior and preserve useful regression mechanics, but their cases and bars are
not calibrated real-query evidence. ADR-0002 allows an experimental trial before P8b; promotion
from that trial requires a calibrated judge, human-label evidence, approved category bars,
harvested regressions and an explicit owner decision.

## What it scores (D-83: only through `/query`)
Every case goes through the deployed `/query` API, so the scores describe what users get.
- **Citation recall** - does the answer cite the expected source document?
- **Refusal correctness (R1)** - does an out-of-corpus query refuse (our `refused` flag) rather than answer?
- **AgentCore judges** (optional, `--judge agentcore`, D-155) - the 4 built-in judges of AgentCore Evaluations,
  per answered case. **Faithfulness** (do the cited sources support the answer?) gates the case: 0.75 or lower
  fails it, 1.0 passes (fault test: every wrong answer scored 0.75 or lower, every correct answer 1.0).
  **Correctness** (against the expected answer) and **ResponseRelevance**, 0-1, are reported per case and as
  per-category means. They gate only where `bars.json` has a `judge` bar, for example
  `"judge": {"correctness": 0.8, "relevance": 0.8}`. None is set: bars are owner inputs (ticket 13).
  **Refusal** is printed for information only; the exact `refused` check stays the refusal gate.

The runner reads each request's audit record by `traceId` from CloudWatch Logs, with IAM credentials.
The record carries the retrieval trace (keys, scores where available, cited flags; D-76), which the
public API never returns. The binary `refused` flag still misses "answered with an inline *I don't
have that*", so the refusal score is a lower bound.

## Files
- `golden_set.json` - categorized cases (factual / exact-identifier / multi-hop / refusal) over
  `sample-corpus/`. **Starter** - expand to ~100–150 real-corpus cases with an owner (ticket 13).
  The scheduled run (`evalSchedule`, D-83) fits about 25 cases: 1 Lambda run of 15 minutes at 35 seconds per case. Run a larger set from a laptop with `run_live_eval.mjs`.
- `bars.json` - per-category minimum pass rate. **Placeholders** - calibrate against measured baselines.
- `live-runner.mjs` - the live runner: `/query` per case, audit record by `traceId`, per-category
  report, observations document. Used by `run_live_eval.mjs` (CLI) and the scheduled runner Lambda
  (`infra/lambdas/eval-runner`, `--context evalSchedule=rate(7 days)`, off by default).
- `score.py` / `scoring.py` - the offline scorer and gate over an observations document (zero AWS
  without `--judge`). Exit 0 at bar, 1 below bar, 2 inconclusive.
- `builtin_judges.py` / `aws_judges.py` - the opt-in judge: AgentCore `Evaluate` with the 4 built-in judges, on 3
  spans built from the question, the cited passages and the answer.
- `draft_golden_set.py` - drafts golden-set candidates with a model, for the owner to approve (D-172). It writes a
  separate file marked `draft, not approved` and never writes `golden_set.json`. Usage: `eval/AGENTS.md`.
- `fixtures/` - a small golden set, bars and two observations documents (at bar, below bar) for the
  scorer's tests and the CI `eval-gate` job. Not owner inputs.
- `tests/` - scorer and judge unit tests (stdlib unittest, fake client, zero AWS).
- `general-use-gate.mjs` - small fail-closed validator for the P8b evidence record. It validates
  references and retention declarations; it does **not** claim the referenced judge or human work
  happened.
- `general-use-gate.example.json` - intentionally invalid placeholder template. It must fail until
  controlled, non-placeholder evidence is supplied after the trial.

## Run
```bash
# unit tests (no AWS)
cd eval && python3 -m unittest discover -s tests -t .

# live run through /query (each case spends one daily-cap unit); the audit read needs
# logs:FilterLogEvents on the audit log group
RAG_BASE_URL=".../prod/" RAG_AUDIT_LOG_GROUP=/rag/audit-retrieval \
  EVAL_OBSERVATIONS_OUT=run.json pnpm run eval:live

# offline gate over that run, with the AgentCore judges (needs boto3 and bedrock-agentcore:Evaluate;
# 4 Evaluate calls per answered case; the question, answer and passages go to AgentCore in eu-west-1)
python3 eval/score.py --observations run.json --judge agentcore

# P8b only: this test protects the fail-closed evidence-record contract.
pnpm run eval:gate:test

# P8b only: validate a controlled approved record. The checked-in example must fail.
pnpm run eval:gate:validate /secure/path/general-use-gate.json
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
- Calibrated numeric bars and a human-reviewed judge protocol.
- Controlled evidence records that satisfy `general-use-gate.mjs` and an actual GitLab CI run that
  invokes the approved regression check. The local validator test alone is not that run.

## What the category labels do and do not measure

Checked 2026-09-24 by classifying every case in `golden_set.json` through the real
`src/modules/router/classifier.ts`. **Of the three `exact-identifier` cases, one reaches the exact
lane with a hit.** The other two pass, but not the way the label implies:

| case | query | classified | why |
|---|---|---|---|
| `e1` | `/api/payments` | **exact** ✅ | a declared `route:` identifier — plus a spurious `service-repo:api/payments` the route text also matches |
| `e2` | error code `AUTH-4031` | exact, then **misses** | the regex cannot tell an error code from a Jira key, and no document declares `jira-key:AUTH-4031`, so the answer comes from the semantic fallback |
| `e3` | feature flag `new_checkout_v2` | **answer** | the classifier's feature-flag pattern requires a trailing `_flag`; the corpus declares `new_checkout_v2` without one, so no identifier is detected at all |

None of that is a bug. `classifier.ts` says outright that precise error-code detection is
"deliberately left out of v1", and docs/01 §7 says not to over-build the classifier ahead of the
eval-gated router scope (ADR-0002). The behaviour is pinned by
`src/modules/router/classifier-ambiguity.test.ts` so that changing it is a decision.

**What it means for the numbers:** a per-category accuracy for `exact-identifier` is not a
measurement of the exact lane. Two of its three cases take the answer lane, like every other case. Read the overall
rate, not that category, until the golden set is curated — which is **E1**, an owner task. The
labels have not been changed here: re-categorising cases silently would move a recorded baseline.
