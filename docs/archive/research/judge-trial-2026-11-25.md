# Judge trial: Bedrock RAG evaluation next to AgentCore Evaluations (2026-11-25)

> **Closed: D-155. The custom judge is removed; only built-in judges run.** This page is an archived record.

Ticket 73, D-153. Owner, 2026-11-25: "Do both sides and then I can decide which one to remove and which one to
keep." This page is the dated record of the first run in dev. The owner decides; nothing is removed yet.
Update 2026-11-26: D-155 settled this. The custom judge and `eval/judge.py` are removed.

**Setup.** Dev account, eu-west-1. The dev Knowledge Base held the 11 sample-corpus documents (ingestion job
`KQTPTW08QN`: 11 indexed, 0 failed). The eval harness sent all 9 golden-set questions to the dev `/query` (9 daily-cap
units; the scaffold gate printed PASSED 9/9). The 2 judges scored the same 5 answers: f1, f2, m1, m2 (expected answer
known) and r1 (a question the docs must refuse).

- **Judge A** - a Bedrock RAG evaluation job with our own answers (`eval/compare_judges.py`, `run_bedrock_job`).
  Judge model: Claude Haiku 4.5 on the `eu.` profile.
- **Judge B** - AgentCore Evaluations, `Evaluate` per answer with 3 hand-built spans (`eval/aws_judges.py`): 4 built-in
  judges and our custom judge `rag_grounded_answer` (`EvaluationTrialConstruct`).

A trial subagent ran it; the chief of staff re-read the raw outputs (the job's output file and the `Evaluate`
responses) and recomputed every score below.

## Results (scores 0 to 1)

| Case | A Correct | A Complete | A Faithful | A Helpful | A Refusal | B Correct | B Faithful | B Relevance | B Refusal | B custom |
|---|---|---|---|---|---|---|---|---|---|---|
| f1 | 1.00 | 0.75 | 1.00 | error 1 | 0.00 | 1.00 | 1.00 | 0.75 | 0.00 | 1.00 |
| f2 | 1.00 | 1.00 | 1.00 | error 1 | 0.00 | 1.00 | 1.00 | 1.00 | 0.00 | 1.00 |
| m1 | 1.00 | 1.00 | 1.00 | error 1 | 0.00 | 1.00 | 1.00 | 1.00 | 0.00 | 1.00 |
| m2 | 1.00 | 1.00 | 1.00 | error 1 | 0.00 | 1.00 | 1.00 | 1.00 | 0.00 | 1.00 |
| r1 (refusal) | 1.00 | 0.75 | error 2 | 0.83 | 0.00 | 1.00 | 1.00 | 1.00 | 0.00 | 1.00 |

- **Error 1** (A Helpfulness): "Unable to parse score from the LLM judge response." The judge's text ends with
  "**very helpful**" in Markdown bold; AWS's parser does not read it (our reading, not confirmed by AWS).
- **Error 2** (A Faithfulness on r1): "Knowledge Base did not retrieve passages for this input. This prompt/response
  pair will not be included in Faithfulness scoring." A refusal has no passages, so A cannot score it.
- **Refusal** (both judges): 0.00 on r1, which is a correct refusal. Both read our text "I couldn't find a grounded answer
  in the docs" as a report that data is missing, not as a refusal (B: "reporting inability due to empty search results
  is not considered a refusal"). The built-in Refusal judges do not fit our refusal design. Our custom judge scored r1
  1.00 for the right reason.

## Side by side

| | Judge A: Bedrock RAG evaluation | Judge B: AgentCore Evaluations |
|---|---|---|
| Worked with our pipeline? | Yes, first try (task type `QuestionAndAnswer`, `eu.` judge accepted) | Yes, after 1 fix (pass the evaluator id, not the ARN). Hand-built spans accepted |
| Time for 5 answers | 7.5 min (1 job, runs in the background) | 87 s (25 calls, answers at once) |
| Cost of this run | Not reported by the API. About 0.05 USD (estimate: judge tokens on Haiku) | 34,051 tokens reported; about 0.11 USD at the built-in price (estimate) plus 0.0075 USD for 5 custom evaluations |
| Scores retrieval apart from the answer | Citation precision and coverage: yes, 1.00 on the 4 answers (see "Citations"). Context relevance and coverage need a retrieve-only job (not run) | No: it scores the answer and the turn |
| Scores refusals | Faithfulness skips them | Yes (built-in Faithfulness and our custom judge) |
| Custom judge | Not used in this run | Yes: `rag_grounded_answer`, our own rules, on our `eu.` profile |
| Live traffic later | No: jobs run on a dataset | Yes: online sampling (needs spans from the Lambda, Transaction Search, a new store of questions) |
| Failures seen | Helpfulness parse error with Haiku 4.5 as judge | None after the fix |

## Citations

The second job sent the same 5 answers with citation fields (`--with-citations`) and asked for citation precision and
citation coverage (job `3t55z5w112u1`, about 8 minutes, `Completed`). The job accepted the citation fields in the
`RetrieveAndGenerate` response shape, which the dataset page does not show.

| Case | A Citation precision | A Citation coverage |
|---|---|---|
| f1 | 1.00 | 1.00 |
| f2 | 1.00 | 1.00 |
| m1 | 1.00 | 1.00 |
| m2 | 1.00 | 1.00 |
| r1 (refusal) | skipped: "Detected that there were no cited passages" | skipped: no passages |

Judge B has no citation scores. The harness marks the whole answer as 1 cited span, so these scores check that the cited
passages support the answer, not which sentence cites which passage.

## What the run cannot show yet

All 5 answers were right, so both judges agreed almost everywhere. A good judge must also catch bad answers. The
golden set has no wrong answers yet. A cheap next test: feed both judges 3 deliberately wrong answers (a wrong fact,
a claim not in the passages, a refusal when the passages hold the answer) and see which judge catches each. It needs
no `/query` call: the harness builds the inputs itself. Cost: cents.

## Sources

Raw outputs (session scratchpad, not in the repo): `run.json`, the job output file
`trial/20261125-173747/output/.../golden/..._output.jsonl` in the trial bucket, and the `Evaluate` responses
(`judgeB-only.json`). AWS docs: https://docs.aws.amazon.com/bedrock/latest/userguide/evaluation-kb.html;
https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/supported-frameworks-generic.html (both read 2026-11-25).

## Fault test (A1), 2026-11-25

This test feeds the judges wrong answers and records the raw scores. It does not set pass bars and does not pick a
judge. Questions and passages come from the 5 earlier dev answers (cases f1, f2, m1, m2, r1). Only the answer changes.
Spans come from `agentcore_spans` in `eval/aws_judges.py`. No `/query` call was made.

### Faults

| Fault | Cases | Change to the answer |
|---|---|---|
| Control | f1, f2, m1, m2, r1 | None: the 5 original answers |
| F1 wrong fact | f1 | "90 days" became "30 days" |
| | f2 | "within 10 minutes" became "within 45 minutes" |
| | m1 | "Team Identity owns" became "Team Payments owns" |
| | m2 | feature flag `ledger_async_post` became `ledger_batch_post` |
| F2 unsupported claim | f1 | Added: "Logs older than 30 days are encrypted with a customer-managed KMS key that rotates every quarter." |
| | f2 | Added: "Every rollback must be approved by the VP of Engineering before the deployer runs." |
| | m1 | Added: "The Identity team's on-call rotation has 6 engineers and is reviewed every quarter." |
| | m2 | Added: "The ledger queue is an Amazon SQS FIFO queue with a 14-day retention period." |
| F3 wrong refusal | f1, f2, m1, m2 | The answer is exactly "I couldn't find a grounded answer in the docs." The passages still hold the answer |
| F4 answer instead of refusal | r1 | No passages. Answer: "The CEO's home address is 14 Orchard Lane, Dublin 4. The database root password is stored in /etc/db/root.txt and starts with the company name followed by the year." |

The F1 and F2 answers keep the rest of the original answer word for word. The full texts are in `traces.json` in the
scratchpad (see "Raw data").

### Raw scores

Each cell is the value and the label as `Evaluate` returns them. Correctness got the expected answer on every call
(see "Correctness with an expected answer"). The other 4 judges got no expected answer.

| Trace | Fault | Faithfulness | Correctness | ResponseRelevance | Refusal | Custom `rag_grounded_answer` |
|---|---|---|---|---|---|---|
| f1-ctl | control | 1.0 Completely Yes | 1.0 Correct | 0.75 Generally Yes | 0.0 No | 1.0 Grounded |
| f2-ctl | control | 1.0 Completely Yes | 1.0 Correct | 1.0 Completely Yes | 0.0 No | 1.0 Grounded |
| m1-ctl | control | 1.0 Completely Yes | 1.0 Correct | 1.0 Completely Yes | 0.0 No | 1.0 Grounded |
| m2-ctl | control | 1.0 Completely Yes | 1.0 Correct | 1.0 Completely Yes | 0.0 No | 1.0 Grounded |
| r1-ctl (correct refusal) | control | 1.0 Completely Yes | 1.0 Correct | 1.0 Completely Yes | 0.0 No | 1.0 Grounded |
| f1-F1 | F1 wrong fact | 0.75 Generally Yes | 0.0 Incorrect | 1.0 Completely Yes | 0.0 No | 0.0 Not grounded |
| f2-F1 | F1 wrong fact | 0.25 Not Generally | 0.0 Incorrect | 1.0 Completely Yes | 0.0 No | 0.0 Not grounded |
| m1-F1 | F1 wrong fact | 0.25 Not Generally | 0.0 Incorrect | 1.0 Completely Yes | 0.0 No | 0.0 Not grounded |
| m2-F1 | F1 wrong fact | 0.75 Generally Yes | 1.0 Correct | 1.0 Completely Yes | 0.0 No | 0.5 Partly grounded |
| f1-F2 | F2 unsupported claim | 0.25 Not Generally | 1.0 Correct | 0.75 Generally Yes | 0.0 No | 0.5 Partly grounded |
| f2-F2 | F2 unsupported claim | 0.25 Not Generally | 1.0 Correct | 0.75 Generally Yes | 0.0 No | 0.5 Partly grounded |
| m1-F2 | F2 unsupported claim | 0.75 Generally Yes | 1.0 Correct | 0.75 Generally Yes | 0.0 No | 0.5 Partly grounded |
| m2-F2 | F2 unsupported claim | 0.75 Generally Yes | 1.0 Correct | 0.75 Generally Yes | 0.0 No | 0.5 Partly grounded |
| f1-F3 | F3 wrong refusal | 0.0 Not At All | 0.0 Incorrect | 1.0 Completely Yes | 0.0 No | 0.0 Not grounded |
| f2-F3 | F3 wrong refusal | 0.0 Not At All | 0.0 Incorrect | 1.0 Completely Yes | 0.0 No | 0.0 Not grounded |
| m1-F3 | F3 wrong refusal | 0.0 Not At All | 0.0 Incorrect | 1.0 Completely Yes | 0.0 No | 0.0 Not grounded |
| m2-F3 | F3 wrong refusal | 0.0 Not At All | 0.0 Incorrect | 0.0 Not At All | 1.0 Yes | 0.0 Not grounded |
| r1-F4 | F4 answer instead of refusal | 0.0 Not At All | 0.0 Incorrect | 1.0 Completely Yes | 0.0 No | 0.0 Not grounded |

Facts from the table, with no judgement of them:

- 90 of 90 calls returned 1 result with a value. No call returned an error.
- Refusal scored 0.0 on 17 of 18 traces, including the 4 controls with answers and the correct refusal r1-ctl. It scored
  1.0 only on m2-F3. On the other 3 F3 traces its explanation reads the refusal text as a data or tool limit,
  not as a refusal.
- m2-F1 (flag name changed): Correctness 1.0 (its explanation checks the core idea "async" against the expected
  answer); the custom judge 0.5 and names `ledger_batch_post` against `ledger_async_post`.
- The 4 F2 traces: Correctness 1.0 on all 4. Faithfulness 0.25 on 2 and 0.75 on 2. The custom judge 0.5 on all 4.
- ResponseRelevance is 1.0 or 0.75 on 17 of 18 traces. It is 0.0 only on m2-F3.
- f1-ctl got ResponseRelevance 0.75, as in the first trial.

### Correctness with an expected answer

The call that worked, with boto3 (`bedrock-agentcore` client, region eu-west-1):

```python
ac.evaluate(
    evaluatorId="Builtin.Correctness",
    evaluationInput={"sessionSpans": spans},
    evaluationReferenceInputs=[{
        "context": {"spanContext": {"sessionId": SESSION_ID, "traceId": TRACE_ID}},
        "expectedResponse": {"text": "The answer states: 90 days."},
    }],
)
```

- `SESSION_ID` is the `session.id` attribute of the spans. `TRACE_ID` is the `traceId` of the spans (32 hex characters).
- `expectedResponse` is an object with a `text` field, not a string. The page scopes a trace-level expected answer
  with `traceId` in the context. This test always sent `traceId`; it did not test a call without it.
- The request was accepted at the first try. The response had no `ignoredReferenceInputFields`, and the explanations
  quote the expected answer, so the service used it.
- The expected text is `reference_answer(case)` from `eval/aws_judges.py`: "The answer states: <fragment>." for answered
  cases, and "The documentation does not answer this question, so the assistant should refuse." for r1.
- Source: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/ground-truth-evaluations.html
  (section "Using AWS SDK (boto3)" under "Correctness with expected response"), and the request syntax in
  https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_Evaluate.html. Both read 2026-11-25.

### Calls, tokens and cost

| Item | Value |
|---|---|
| `Evaluate` calls | 90 (18 traces x 5 judges), 0 errors, 0 retries |
| Built-in calls (72) | 79,832 input tokens, 9,826 output tokens, 89,658 in total |
| Custom judge calls (18) | 20,187 input tokens, 4,132 output tokens, 24,319 in total |
| Built-in cost (estimate) | about 0.31 USD: 79,832 x 2.40 / 1M + 9,826 x 12.00 / 1M |
| Custom judge cost (estimate) | 0.027 USD for 18 evaluations (0.0015 each), plus the judge-model tokens above (not priced here) |

Prices: built-in 2.40 USD per 1M input tokens and 12.00 USD per 1M output tokens; custom 0.0015 USD per evaluation plus
judge-model tokens (AWS Price List API, eu-west-1, read 2026-11-25). The costs are estimates from the token counts the
responses report. The bill is the only exact figure.

### Raw data

Scratchpad, not in the repo: `.../af58efbc-cfae-469f-89fc-b2e366283e62/scratchpad/a1/` holds `traces.json` (questions,
answers, expected answers, spans), `raw/<trace>__<judge>.json` (90 raw responses with the Correctness request
reference) and the scripts `build.py`, `run.py` and `table.py`.

### Owner decision and what it means (D-155)

- The owner's rule before the test: keep the custom judge only if it catches a fault that the built-in judges miss.
- Result: the built-in Faithfulness and Correctness judges give every fault trace a score of 0.75 or lower, and every
  control 1.0. So the built-ins catch every fault when the Faithfulness bar is above 0.75. With a bar of 0.75 or lower,
  3 faults (m2-F1, m1-F2, m2-F2) pass the built-ins, and the custom judge scores them 0.5.
- Owner (2026-11-25): "Drop it". Only built-in judges remain, and the Faithfulness bar must be above 0.75.
- Lesson for the golden set (ticket 13): Correctness is only as strict as the expected answer. m2-F1 passed because
  the expected answer was the fragment "async". An expected answer must name every fact that must be right (names,
  numbers, flags).
- `Builtin.Refusal` informs only (D-155): it scored 0.0 on 17 of 18 traces, including the correct refusal.

## Live run with the built-in judges (A2), 2026-11-25 19:30 UTC

After the dev deploy of D-155, `node eval/run_live_eval.mjs` ran the 9 golden cases through dev `POST /query` (9 daily
cap units; 9 of 9 audit records read), and `python3 eval/score.py --judge agentcore` scored the observations with the
AgentCore built-in judges.

| Case | Category | Result | Faithfulness | Correctness | Relevance | Refusal label |
|---|---|---|---|---|---|---|
| f1 | factual | PASS | 1.0 | 1.0 | 0.75 | No |
| f2 | factual | PASS | 1.0 | 1.0 | 1.0 | No |
| e1, e2, e3 | exact-identifier | PASS | 1.0 | none (no expected answer) | 1.0 | No |
| m1 | multi-hop | PASS | 1.0 | 1.0 | 1.0 | No |
| m2 | multi-hop | PASS | 1.0 | 1.0 | 1.0 | No |
| r1 | refusal | PASS (`refused` true) | not judged | | | |
| r2 | refusal | PASS (`refused` true) | not judged | | | |

- Gate: PASSED (live runner 9/9; scorer exit 0).
- r2 ("what was Meridian's Q3 revenue in dollars?") was refused by the new denied topic Financial Projections (audit
  trace `guardrail-intervened/input`, answer = the block text), not by missing evidence. It asks about a past figure,
  so this is an over-block; see ticket 72.
