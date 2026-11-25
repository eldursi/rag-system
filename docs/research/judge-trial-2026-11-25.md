# Judge trial: Bedrock RAG evaluation next to AgentCore Evaluations (2026-11-25)

Ticket 73, D-153. Owner, 2026-11-25: "Do both sides and then I can decide which one to remove and which one to
keep." This page is the dated record of the first run in dev. The owner decides; nothing is removed yet.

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
