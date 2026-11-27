# AgentCore Evaluations: what input it needs from our pipeline (2026-11-25)

> **Closed: D-155. AgentCore Evaluations is built with its built-in judges and an exact `refused` gate.** This page is an archived record.

Ticket 73, step 1, research part. The owner adopted AgentCore Evaluations ([D-149](../../decision-log.md#d-149)).
This page answers the 5 questions the handoff asked before the spike. It is a dated record. No AWS resource was
created or changed.

**Method.** 1 research agent read the AWS docs, the API references and the AWS Price List API, and made read-only
calls in dev (eu-west-1). It had the system facts and none of our verdicts. The chief of staff then re-checked the
claims that decide the spike (marked **checked**) with the AWS docs and read-only calls: `ListEvaluators` and
`GetTraceSegmentDestination` in eu-west-1, and the repo code. `[VERIFY]` marks a claim no one proved.
All sources were read on 2026-11-25.

## Short answers

| Question (handoff) | Answer |
|---|---|
| Which span types and attributes does the service read? | 3 span roles: invoke agent, inference (chat) and execute tool. Each span needs `gen_ai.operation.name` (or `openinference.span.kind`), and the session needs `session.id`. The scope name must start with `opentelemetry.instrumentation.` or `openinference.instrumentation.`. Retriever spans are not read. **Checked.** |
| Must CloudWatch Transaction Search be on? | Yes for online evaluation. For on-demand `Evaluate` with spans in the request: not stated `[VERIFY]`. It is **off** in dev (**checked**). |
| The ADOT Node.js Lambda layer for eu-west-1? | `arn:aws:lambda:eu-west-1:615299751070:layer:AWSOpenTelemetryDistroJs:18` (created 2026-11-21, lists `nodejs24.x`). Higher versions returned AccessDenied, so 18 may not be the latest `[VERIFY]`. It cannot see inside `RetrieveAndGenerate` (see section 4). |
| Built-in evaluators: names and inputs? | 32 in eu-west-1 (**checked**, `ListEvaluators`). For us: `Builtin.Faithfulness`, `Builtin.Correctness` (takes an expected answer), `Builtin.ResponseRelevance`, `Builtin.Refusal`, `Builtin.Helpfulness`. No `Builtin.ContextRelevance` in eu-west-1. |
| Can a custom evaluator use an `eu.` profile? | Probably, but not proven. The judge is a Bedrock model by `modelId`; AWS examples use `global.` and `us.` profile ids, none use `eu.` `[VERIFY]` in the spike. |

## 1. What the service reads

- **Span roles.** The service reads 3 roles: invoke agent, inference and execute tool. It skips other spans, for
  example retriever and guardrail spans. The AWS blog lists a "retriever span (context; not required by evaluators)"
  (AWS ML blog, "Evaluate any agent framework with Amazon Bedrock AgentCore Evaluations":
  https://aws.amazon.com/blogs/machine-learning/evaluate-any-agent-framework-with-amazon-bedrock-agentcore-evaluations/).
- **Sessions and turns.** "A session is grouped by `session.id`." 1 trace id is 1 user turn (same blog).
- **Scope name (checked).** "Emit spans under a scope name that starts with `opentelemetry.instrumentation.*` or
  `openinference.instrumentation.*`. The service reads only these prefixes with generic framework support."
  The service also "skips a span that carries no recognized identifying attribute"
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/supported-frameworks-generic.html).
- **A fallback with less data (checked).** "If you cannot set convention attributes, you can still evaluate the
  top-level agent turn. Set the `agentcore.invocation.user_prompt` and `agentcore.invocation.agent_response` span
  attributes ... The service reads these attributes from any scope" (same page). This gives the question and the
  answer only. The judge then sees no retrieved passages, so a faithfulness score has nothing to check against.
- **Attributes (OpenTelemetry convention).** `gen_ai.operation.name` is `invoke_agent`, `execute_tool` or `chat`.
  Question: `gen_ai.task.input` (or the event `body.input`). Answer: `gen_ai.task.output`. Model messages:
  `gen_ai.input.messages` and `gen_ai.output.messages`. Tool: `gen_ai.tool.name`, `gen_ai.tool.call.arguments`,
  `gen_ai.tool.call.result` (same page).
- **Consequence for a RAG answer.** The judge sees retrieved passages only when they appear as a tool result or
  inside the inference messages. So we model retrieval as 1 `execute_tool` span whose result holds the passages.
  This is our reading of the docs, not an AWS statement.

## 2. Passing spans in the request

- `Evaluate` takes `evaluationInput.sessionSpans`, an array of 1 to 20,000 JSON spans
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_EvaluationInput.html).
- An AWS blog says: "For on-demand evaluation, you provide span data directly in the API call"
  (https://aws.amazon.com/blogs/machine-learning/automated-agent-evaluation-with-amazon-bedrock-agentcore-and-github-actions/).
- Limits: 1 evaluator per call, 200 MB and 20,000 spans per call, 200,000 input tokens per evaluation, 10 results per
  call (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/bedrock-agentcore-limits.html;
  https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/getting-started-on-demand.html).
- Ground truth: `Builtin.Correctness` takes an expected response through `evaluationReferenceInputs`
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/ground-truth-evaluations.html).
- Hand-built spans (made by our eval harness, not by a tracer): no AWS example does this `[VERIFY]`. The spike proves it.

## 3. CloudWatch Transaction Search

- Online evaluation needs it: "Evaluation requires it in both delivery modes"
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/supported-frameworks-telemetry.html).
- The on-demand guide lists it as a prerequisite, but no page says that `Evaluate` checks it when the spans are in the
  request `[VERIFY]` (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/getting-started-on-demand.html).
- It is an account-wide switch. Spans then go to the `aws/spans` log group at CloudWatch Logs prices
  (https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Enable-TransactionSearch.html). The eu-west-1 price
  per GB is `[VERIFY]`.
- **Dev today (checked):** `GetTraceSegmentDestination` in eu-west-1 returns `Destination: "XRay"`,
  `Status: "ACTIVE"`. So Transaction Search is off, and the account has no `aws/spans` log group.

## 4. Spans from the Node.js query Lambda

- **The layer.** Version 18 above lists `nodejs18.x` to `nodejs24.x`, arm64 and x86_64 (read with
  `GetLayerVersionByArn`). The Lambda Application Signals page lists runtimes only up to Node.js 22 `[VERIFY]`.
- **Module format (checked).** ADOT Node.js "doesn't support the ESM module format"
  (https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-Application-Signals-Enable-Troubleshoot.html).
  The repo's `package.json` says `"type": "module"`, but the query Lambda bundle is CommonJS: `NodejsFunction` sets no
  `format`, and its default is `OutputFormat.CJS` (`node_modules/aws-cdk-lib/aws-lambda-nodejs/lib/types.d.ts`).
  So this limit does not block us.
- **What auto-instrumentation sees.** The upstream `@opentelemetry/instrumentation-aws-sdk` covers only the Bedrock
  Runtime calls (`Converse`, `InvokeModel` and their streams). The ADOT extension for Bedrock Agent Runtime sets only
  ids such as the Knowledge Base id; it records no question, passages or answer (research agent, read in the
  GitHub sources). Our main model call runs inside `RetrieveAndGenerate`, in the Bedrock service. So no layer can
  capture it. The Lambda must write its own spans by hand, with the OpenTelemetry JS SDK, under a tracer named
  `opentelemetry.instrumentation.<name>`.
- **Export.** By hand: OTLP to `https://xray.eu-west-1.amazonaws.com/v1/traces`, signed with SigV4. "The OTLP traces
  endpoint requires Transaction Search"
  (https://docs.aws.amazon.com/xray/latest/devguide/xray-opentelemetry-bearer-token.html). Whether the upstream OTLP
  exporter signs SigV4 by itself is `[VERIFY]`.
- **Personal data.** Spans with the question, passages and answer land in `aws/spans`. That is a new store of user
  questions, so `docs/system/data-flow-inventory.md` must name it with its retention.

## 5. Built-in evaluators (checked: `ListEvaluators`, eu-west-1)

| Level | Evaluators |
|---|---|
| TRACE (1 turn) | Correctness, Faithfulness, Helpfulness, ResponseRelevance, Conciseness, Coherence, InstructionFollowing, Refusal, Harmfulness, Stereotyping |
| SESSION | GoalSuccessRate, FailureAnalysis, TrajectoryExactOrderMatch, TrajectoryInOrderMatch, TrajectoryAnyOrderMatch |
| TOOL_CALL | ToolSelectionAccuracy, ToolParameterAccuracy, SkillSelectionAccuracy, SkillInstructionFollowing |
| Third party | 10 DeepEval and 3 AutoEval evaluators (for example `ThirdParty.DeepEval.PIILeakage`) |

- All ids start with `Builtin.` (for example `Builtin.Faithfulness`). `Builtin.ContextRelevance` appears in blogs but
  not in this list.
- Trace-level evaluators get the placeholders `{context}` and `{assistant_turn}`
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/prompt-templates-builtin.html).
- Faithfulness judges "whether the AI assistant's response conflicts with the conversation history", which includes
  tool results (same page).
- Refusal: "Reporting inability due to ... missing data is NOT a refusal" (same page). Our grounding refusal ("the
  sources do not answer this") may therefore score as not a refusal. The spike checks this.

## 6. Custom evaluators and the EU

- The judge is "an Amazon Bedrock foundation model, invoked through either the Amazon Bedrock Runtime endpoint ... or
  the Amazon Bedrock Mantle endpoint", set by `modelId`
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/create-evaluator.html, **checked**).
  The API reference says it "Must be a supported foundation model available in your region"
  (https://docs.aws.amazon.com/bedrock-agentcore-control/latest/APIReference/API_BedrockEvaluatorModelConfig.html).
  AWS examples use `global.` and `us.` profile ids. An `eu.` profile id or an application inference profile is
  `[VERIFY]`.
- Built-in evaluators called from eu-west-1 process data in 6 EU Regions (eu-central-1, eu-north-1, eu-south-1,
  eu-south-2, eu-west-1, eu-west-3). "Your data will remain stored only in the region where the request originated"
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/evaluations-cross-region-inference.html, **checked**).
- The same page: "If your use case requires avoiding cross region inference, you can create Custom evaluators that
  operate without CRIS" (**checked**). An `eu.` profile is cross-Region inference too, but inside the EU, like our
  answer model.

## 7. Infrastructure as code, price, quotas, data stored

- **CloudFormation.** `AWS::BedrockAgentCore::Evaluator` and `AWS::BedrockAgentCore::OnlineEvaluationConfig` are
  available in eu-west-1 (AWS regional availability API). The repo's `aws-cdk-lib` 2.277.0 has L1 and L2 constructs
  for both (`aws-cdk-lib/aws-bedrockagentcore`).
- **Price (AWS Price List API, eu-west-1, service code `AmazonBedrockAgentCore`).** Built-in evaluators: 2.40 USD per
  million input tokens and 12.00 USD per million output tokens (Tier1); 1.80 and 9.00 (Tier2, probably the batch
  rate `[VERIFY]`). Custom evaluator: 0.0015 USD per evaluation, plus the judge model's tokens.
- **Estimate (not measured).** 150 questions × 5 trace-level evaluators × 5,000 input and 300 output tokens is about
  11.70 USD per full run. Most golden-set runs will use fewer evaluators.
- **Quotas.** 1,200 built-in evaluations a minute (not adjustable); 1,000,000 input tokens a minute (adjustable). The
  run above needs about 3.75 million tokens, so it must take at least 4 minutes
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/bedrock-agentcore-limits.html).
- **Data stored.** Online evaluation writes results to `/aws/bedrock-agentcore/evaluations/results/<config-id>`
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/results-and-output.html). On-demand results come
  back in the response; no page says they are stored `[VERIFY]`. The retention of the results log group is not
  documented `[VERIFY]`.

## What this means for step 1 (a proposal; the owner decides)

Ticket 73 says: try spans from the Lambda first (owner, D-150), and fall back to spans built by the eval harness.
The facts above change the cost of the 2 paths.

| | Path A: spans built by the eval harness | Path B: spans from the query Lambda |
|---|---|---|
| What it builds | The harness sends a golden-set question to `/query`, then builds 3 spans (agent turn, retrieval as a tool, model call) and calls `Evaluate` with them | The Lambda writes the same 3 spans with the OpenTelemetry JS SDK and exports them by OTLP |
| AWS changes in dev | None for built-in evaluators (`Evaluate` is a call, not a resource). 1 `CreateEvaluator` for the custom judge | Transaction Search on (account-wide), the X-Ray write permission on the Lambda role, a Lambda deploy; plus the custom evaluator |
| New store of questions | None found (results return in the response `[VERIFY]`) | `aws/spans` holds questions, passages and answers; needs a data-flow inventory row and a retention |
| What it proves | The input shape that `Evaluate` accepts, and the scores | The same, plus the path that online evaluation (later) needs |
| Passages the judge sees | Only the cited passages: `RetrieveAndGenerate` returns only cited references `[VERIFY]` | The same |

**Proposal.** Run path A first. It proves the input shape with no account-wide change and no new store of questions.
Path B is needed only for online evaluation of live traffic, which ticket 73 step 4 puts in a separate ticket. If the
owner wants path B first, the spike first needs the owner's yes to turn on Transaction Search in dev.

**AWS actions that need the owner's yes before the spike (owner rule 2026-11-25):**
1. `Evaluate` calls with 2 built-in evaluators on 3 sample-corpus questions. No resource is created. Cost: well under
   1 USD (estimate). Data goes to the 6 EU Regions above.
2. 1 `CreateEvaluator` (a custom LLM judge on the `eu.` Claude Haiku 4.5 profile), deleted after the spike unless the
   owner keeps it.
3. Path B only: Transaction Search on in dev, and a dev deploy of the Lambda spans.

## Where this page disagrees with earlier records (agent-written)

1. [why-not-native-aws-2026-11-25.md](../../research/why-not-native-aws-2026-11-25.md), Evaluations row, says "a custom judge can
   use an `eu.` profile [6]". Its source [6] shows that custom evaluators avoid AWS-chosen cross-Region inference,
   and examples with `global.` and `us.` profile ids. No AWS page shows an `eu.` id. The claim should read `[VERIFY]`
   until the spike proves it.
2. Ticket 73 step 1 expects the ADOT layer to help. The layer cannot see inside `RetrieveAndGenerate`, so path B needs
   spans written by hand in either case.

## Sources

All read 2026-11-25. AWS docs and blogs are linked in the sections above. AWS APIs (eu-west-1, read-only):
`bedrock-agentcore-control ListEvaluators`, `xray GetTraceSegmentDestination`, `lambda GetLayerVersionByArn`, the
AWS Price List API (`AmazonBedrockAgentCore`) and the AWS regional availability API. ADOT for Lambda:
https://aws-otel.github.io/docs/getting-started/lambda. Repo: `infra/constructs/query-api-construct.ts` (`QueryFn`
bundling), ticket 73, [D-149](../../decision-log.md#d-149), [D-150](../../decision-log.md#d-150).
