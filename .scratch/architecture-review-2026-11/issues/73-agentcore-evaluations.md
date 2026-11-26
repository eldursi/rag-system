# 73 — Judge answer quality with AgentCore Evaluations (owner decision 2026-11-25)

Status: ready-for-human (only step 3 is left: about 30 hand labels, kappa, sealed holdout)
Blocked by: 13 (step 3, calibration, needs the owner's golden set); steps 1, 2 and 4 are done (D-155)
Plan row: owner decision 2026-11-25 ([D-149](../../../docs/decision-log.md#d-149)); research `docs/research/why-not-x-and-aws-samples-2026-11-25.md`
Spec: ../spec.md (Evaluation)

## What to build
AgentCore Evaluations is an AWS service that scores answers with an LLM judge (built-in or custom
evaluators). The owner chose to adopt it. It is available in eu-west-1: `Evaluate`, `CreateEvaluator` and
`CreateOnlineEvaluationConfig` (AWS regional availability API, read 2026-11-25).

**The open risk.** Evaluations reads OpenTelemetry spans. A span is one timed step of a request. The spans
must carry `session.id`, and their scope name must start with `opentelemetry.instrumentation.` or
`openinference.instrumentation.` (AWS ML blog, "Evaluate any agent framework with Amazon Bedrock AgentCore
Evaluations", read 2026-11-25; `EvaluationInput.sessionSpans`,
https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_EvaluationInput.html). Our query Lambda
(Node.js, raw AWS SDK) emits no such spans today.

1. **Spike (prove the input).** The owner notes that the Node.js query Lambda can emit OpenTelemetry spans
   itself, so try that first: the OpenTelemetry JS SDK (or the ADOT Lambda layer for Node.js) with a tracer
   whose name starts with `opentelemetry.instrumentation.`, GenAI semantic-convention attributes and a
   `session.id`. Research first: which span types and attributes the service reads (the blog names 3 span
   types), whether CloudWatch Transaction Search must be on, and the ADOT layer ARN for eu-west-1 `[VERIFY]`.
   Fallback: `sessionSpans` built by the eval harness from 3 observations (question, retrieved passages, answer,
   citations). Use 1 built-in evaluator and 1 custom LLM-judge evaluator on an `eu.` inference profile. Done
   when scores come back for 3 questions. Stop and report if neither path works.
2. **Offline run.** Score the golden set (ticket 13) with the same evaluators, next to `eval/judge.py`.
   Report retrieval and answer scores separately (source precision, coverage, groundedness), following
   `aws-samples/sample-eval-first-building-enterprise-agents-with-agentcore` (`evaluators/`).
3. **Calibrate.** Compare the judge with about 30 hand labels (Cohen's kappa) and keep a sealed holdout
   (`aws-samples/sample-agentcore-launchpad`, `docs/agent-dlc-design.md`).
4. **Decide.** Keep `judge.py`, replace it, or run both. Online sampling of live traffic needs spans from the
   Lambda: a separate ticket if step 1 shows it works.

## Done when
- [x] Step 1 result recorded with the request shape that works (D-155, `docs/research/judge-trial-2026-11-25.md`).
- [x] Evaluators: the built-in judges need no CDK resource. The custom judge, `judge.py` and the side-by-side run were dropped by the owner decision (D-155).
- [x] `docs/system/data-flow-inventory.md` names what Evaluations stores (1 `[VERIFY]` is left: what AWS keeps after an on-demand `Evaluate`).
- [x] Decision-log entry (D-155).
- [ ] Step 3: about 30 hand labels, Cohen's kappa against the built-in judges, and a sealed holdout.
- [ ] Green checkpoint with test counts after step 3.

## Cost
Custom evaluator 0.0015 USD per evaluation plus judge-model tokens; built-in evaluators 2.40 USD per million
input tokens and 12.00 USD per million output tokens (AWS Price List API, eu-west-1, read 2026-11-25).

## Risks
- Built-in evaluators run with cross-Region inference inside Europe; a custom evaluator on an `eu.` profile
  keeps the judge in the EU too (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/evaluations-cross-region-inference.html).
- Creating evaluators in dev changes AWS: ask the owner before the deploy (owner rule 2026-11-25).
- A live run spends the daily cap (1 unit per case).

## Comments
- 2026-11-25: owner liked 2 aws-samples ideas that land here: separate retrieval and answer scores (step 2) and judge calibration with a sealed holdout (step 3). Owner: the Node.js Lambda can emit OpenTelemetry spans (step 1 now tries that first). D-150.
- 2026-11-25 (step 1 research): `docs/research/agentcore-evaluations-input-2026-11-25.md`. Findings: the service reads 3 span roles (agent turn, model call, tool call) and skips retriever spans, so retrieval goes in as a tool result; the scope name must start with `opentelemetry.instrumentation.`; Transaction Search is off in dev and is needed for spans from the Lambda (OTLP endpoint) and for online evaluation; the ADOT layer cannot see inside `RetrieveAndGenerate`, so Lambda spans are hand-written in any case; the bundle is CommonJS, so ADOT's ESM limit does not apply; an `eu.` judge profile is `[VERIFY]`. Proposal: path A first (spans built by the eval harness, sent inline to `Evaluate`). Owner input needed before the spike: path A or B, and a yes for (1) `Evaluate` calls with built-in evaluators, (2) 1 `CreateEvaluator`, (3) path B only: Transaction Search on in dev.
- 2026-11-25 (evening, D-153): owner: "Do both sides and then I can decide which one to remove and which one to keep"; our own judge script goes after the comparison. Built: `evalTrial=on` resources, `eval/aws_judges.py`, `eval/compare_judges.py` (Bedrock RAG evaluation job with our own answers next to AgentCore Evaluate). Next: dev deploy and sample corpus (owner yes), then the 5-case run (f1, f2, m1, m2, r1).
- 2026-11-25 (step A2, D-155): built the AgentCore judge path in the offline scorer. `eval/builtin_judges.py` calls the 4 built-in judges per answered case through an injected `bedrock-agentcore` client (boto3 only when the judge runs); `score.py --judge agentcore` (env `EVAL_JUDGE`) replaces `--judge-model-arn`. Faithfulness 0.75 or lower fails a case; Correctness (with the expected answer, session and trace ids) and relevance are reported and gate only with a `judge` bar; the Refusal label is information only; a judge error makes the run inconclusive. Deleted: our own judge, the trial runner, the Bedrock job input builder, the trial construct and its test. Docs updated; AWS retention of an on-demand `Evaluate` is `[VERIFY]` in `docs/system/data-flow-inventory.md` (the results page covers online evaluation only).
- 2026-11-25 (night, D-155, status): done: step 1 (spans built by the harness, `Evaluate` accepted), step 2 (the
  offline run: `python3 eval/score.py --judge agentcore`; live in dev 2026-11-25 19:30 UTC the 9 golden cases passed,
  Faithfulness 1.0 on all 7 answered cases), step 4 (owner decided: built-in judges only, `judge.py` and the custom
  judge removed, the exact `refused` flag gates refusals). Fault test A1 is in
  `docs/research/judge-trial-2026-11-25.md`. Done-when notes: the built-in judges need no CDK resource (only the
  dropped custom judge did); the side-by-side with `judge.py` is replaced by the owner's decision; the data-flow
  inventory names the judge data, with 1 `[VERIFY]` (what AWS keeps after an on-demand `Evaluate`). Left: step 3,
  calibration against about 30 hand labels with a sealed holdout, after ticket 13. Later, a separate ticket: online
  evaluation of live traffic (spans from the Lambda, Transaction Search on, account-wide).
