# Should we have used Amazon Bedrock AgentCore? (2026-11-25)

> **Closed: D-149 and D-154. AgentCore Evaluations is kept; no other AgentCore runtime is adopted.** This page is an archived record.

Owner question (2026-11-25): "Should I have used AgentCore at any point?"
Sources were read on 2026-11-25 with the AWS documentation tools, after loading the `amazon-bedrock`
skill. No AWS resource was changed. This page is a dated record.

AgentCore is AWS's service family for running AI agents. An agent is a model that plans steps and
calls tools in a loop. AgentCore has these parts: Harness (a managed agent loop set by configuration),
Runtime (hosts agent code you write), Memory, Gateway (exposes APIs as agent tools), Identity, Policy,
Observability and Evaluations (judges answer quality).

> **Under independent review (owner, 2026-11-25).** This page judges AgentCore against our current design and the
> agent-written ADR-0017 and D-127. The owner asked for an independent assessment that questions those records and answers
> "why not native AWS?". Read the verdict below as provisional.
>
> **Review written (2026-11-25):** [why-not-native-aws-2026-11-25.md](../../research/why-not-native-aws-2026-11-25.md). It corrects 2 statements on this page (Gateway and REST APIs; Harness guardrails).

## Verdict: no, not so far

Our system is 1 search and 1 answer per question, with no agent loop (D-142). AgentCore's main value is
running and governing agent loops, so no past decision needed it. 2 parts are worth knowing:
AgentCore Evaluations (for ticket 12) and AgentCore Harness (only if D-142 reopens).

## Each decision point

| When | Our decision | AgentCore part | Would it have been better? | Why |
|---|---|---|---|---|
| 2026-07-14, engine (ADR-0017) | Knowledge Base on S3 Vectors with `RetrieveAndGenerate`, 1 pass | Runtime, Harness | No | No agent loop was planned. A Lambda function behind API Gateway is cheaper and simpler than a hosted agent. |
| 2026-11-19, follow-up questions (D-120) | Bedrock's own `sessionId` on `RetrieveAndGenerate` | Memory | No, not yet | Already compared in `bedrock-conversation-context-verdict-2026-11-19.md`: Memory fits "only if we move to AgentCore". It would fix 1 gap: a page reload loses the thread. |
| 2026-11-25, per-user limits (UI-2, D-139, D-141) | Limits in the Backstage backend | Gateway rate limits [H] | No | Gateway limits traffic to agent tools, not to our REST API. The Backstage backend is the only place that knows the signed-in user. |
| Answer-quality judge (ticket 12, open) | `eval/judge.py` with Bedrock Converse, run through `/query` | Evaluations | **Maybe, later** | See the next section. |
| Agentic retrieval (D-142, closed until evidence) | None | Harness | **Maybe, if D-142 reopens** | See the section after it. |
| Per-user sign-in, access policy | Out of scope (ADR-0010, ADR-0019) | Identity, Policy | No | Our corpus is readable by every employee. Backstage does the sign-in. |

## AgentCore Evaluations: worth a spike when ticket 12 starts

- It has 13 built-in judges. 4 match our questions: Faithfulness, Correctness, Response Relevance and
  Refusal [A]. It also runs online evaluation, a sample of live traffic with results in CloudWatch [D].
- Built-in judges use cross-Region inference inside the same geography, and the data stays in the
  source Region [E]. For strict single-Region processing, you use a custom judge with your own model [E].
- **The blocker:** it reads OpenTelemetry traces from CloudWatch. Each span must carry a scope name from a
  supported library (`opentelemetry.instrumentation.*` or `openinference.instrumentation.*`) and a
  `session.id` [D]. Our query Lambda emits no such spans. We would add tracing instrumentation first.
  Whether a Lambda that calls `RetrieveAndGenerate` directly produces usable spans is `[VERIFY]`.
- **What it could replace:** `eval/judge.py` and part of the `eval-runner` schedule (D-83).
- **Cost:** `[VERIFY]` on the AgentCore pricing page (each judge also spends model tokens).
- **Recommendation:** time-box a spike inside ticket 12, after the owner approves the golden set
  (ticket 13). Keep `judge.py` until the spike shows the traces work.

## AgentCore Harness: the managed form of D-142 option (a)

- Harness is "a managed agent loop": model, prompt, tools, memory and limits are configuration. "The loop
  is powered by Strands Agents" [F]. D-142 option (a) is a custom Strands loop, so Harness is the
  managed way to build it.
- Each session runs in its own microVM with a shell and file tools [F]. For a question-and-answer
  service, we would turn those tools off and set `maxIterations`, `maxTokens` and `timeoutSeconds`.
- No Knowledge Base tool is listed. Retrieval would come through Gateway, a remote MCP server or an
  inline function [F] `[VERIFY]`. No guardrail setting is listed for Harness [F]; `AnswerPolicy.finalise`
  would still run in our code after the loop, as AGENTS.md rule 5 requires.
- Classic Bedrock Agents is in maintenance mode and closed to new customers. AWS points new agent work to
  AgentCore Harness [G].
- **Recommendation:** none now. If the golden set shows multi-part questions fail (D-142), the new ADR
  compares Harness, a custom Strands loop and a Managed Knowledge Base agentic lane.

## Region check (EU only, AGENTS.md rule 1)

AgentCore is available in Europe (Ireland), Frankfurt, London, Paris and Stockholm [A], [B]. The
regional-availability API reports these operations as available in eu-west-1 and eu-central-1:
`InvokeAgentRuntime`, `CreateEvent` (Memory), `CreateHarness`, `CreateGateway`,
`CreateOnlineEvaluationConfig` and `Evaluate` [C]. The slide note "AgentCore in eu-west-1: not yet
confirmed" was out of date; it is corrected.

## Sources (all read 2026-11-25)

- [A] Amazon Bedrock AgentCore FAQs: https://aws.amazon.com/bedrock/agentcore/faqs/
- [B] AgentCore supported AWS Regions: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agentcore-regions.html
- [C] AWS regional availability API, `Bedrock AgentCore` and `Bedrock AgentCore Control` operations, eu-west-1 and eu-central-1.
- [D] AWS ML blog, "Evaluate any agent framework with Amazon Bedrock AgentCore Evaluations": https://aws.amazon.com/blogs/machine-learning/evaluate-any-agent-framework-with-amazon-bedrock-agentcore-evaluations/
- [E] AWS ML blog, "Build reliable AI agents with Amazon Bedrock AgentCore Evaluations": https://aws.amazon.com/blogs/machine-learning/build-reliable-ai-agents-with-amazon-bedrock-agentcore-evaluations/
- [F] AWS `amazon-bedrock` skill, `references/agentcore-harness.md`; Harness overview: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/harness.html
- [G] Bedrock Agents classic maintenance mode: https://docs.aws.amazon.com/bedrock/latest/userguide/agents-classic-maintenance-mode.html
- [H] AWS ML blog, "Configure rate limits for AI traffic on AgentCore gateway" (2026-08-06): https://aws.amazon.com/blogs/machine-learning/configure-rate-limits-for-ai-traffic-on-agentcore-gateway/
- Repo: `docs/research/bedrock-conversation-context-verdict-2026-11-19.md` (AgentCore Memory), D-120, D-142, ADR-0017.
