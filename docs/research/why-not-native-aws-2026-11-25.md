# Why not native AWS? AgentCore, AgentCore Gateway and a Managed Knowledge Base (2026-11-25)

Owner question (2026-11-25): "Why are you not using the native AWS implementations?" The owner thinks
Amazon Bedrock AgentCore may be good. This page is a dated record. No AWS resource was changed.

**Method.** 3 research agents worked in parallel. Each had a narrow brief with the system facts and none
of our verdicts: (1) AgentCore Harness, Runtime, Memory, Evaluations and Identity; (2) AgentCore Gateway
with Policy and rate limits; (3) a Managed Knowledge Base with `Retrieve` and `AgenticRetrieveStream`.
Each loaded the AWS `amazon-bedrock` skill first. The chief of staff checked the decisive claims against
the AWS docs, read unit prices from the AWS Price List API (eu-west-1, read 2026-11-25), and computed the
costs with a script. ADR-0017, D-127, D-142 and [agentcore-fit-2026-11-25.md](agentcore-fit-2026-11-25.md)
were read only after that. Agents wrote those records; the last section says where this page disagrees.

**Load.** The owner expects about 25 daily users (2026-11-25). At 5 questions each, that is 125 questions
a day: 2,750 a month on 22 working days, and at most 3,750 a month if the daily cap is 125.

## Recommendation (the owner decides)

**Owner decision (2026-11-25):** accepted, with ADR-0017 and D-142 amended ([D-148](../decision-log.md#d-148)).
Later the same day ([D-149](../decision-log.md#d-149)): the Managed Knowledge Base is **closed** (the store must be our S3 vector bucket),
AgentCore Evaluations is **adopted** (ticket 73), and AgentCore Gateway is a later option for our own MCP server (D-152)
([why-not-x-and-aws-samples-2026-11-25.md](why-not-x-and-aws-samples-2026-11-25.md)). Items 3 and 4 below are superseded.

1. Keep the serving path: 1 Lambda, `RetrieveAndGenerate` on the Knowledge Base on S3 Vectors, 1 grounding gate.
2. Do not adopt AgentCore Harness, Runtime, Memory, Identity or Gateway now. Each has a reopen condition below.
3. Spike 1, optional, inside ticket 12: AgentCore Evaluations as a second judge over the golden set.
4. Spike 2, the strongest native candidate: a Managed Knowledge Base built beside the current one, queried
   with `Retrieve` and our existing Converse path (D-100). Start it when 2 things are true: the golden set
   (ticket 13) has approved answers, and AWS states in writing where the managed embedding model and
   reranker run. I found no AWS page that states it.
5. Separate, from the user count: the production `dailyCap` would be 125 (users × 5). It is 10 in
   `deployment/production.json`. Not changed here.

## Most of the path is already native

Bedrock does retrieval, generation, citations, follow-up sessions (`RetrieveAndGenerate`), PII masking and
the grounding check (Guardrails, `ApplyGuardrail`). AWS Budgets trips the kill switch. API Gateway throttles.
Our own code is the freshness gate, the daily cap, the exact lookup, the audit record, the exporters and the
Backstage per-user limits. So "why not native?" asks 2 questions: should a native service replace those
parts, and should a native engine (an agent loop or a Managed Knowledge Base) replace the 1-pass call?

## Option by option

| Option | What it replaces | What we would lose or rework | Cost at 25 users (a month) | EU | Effort, lock-in | Verdict |
|---|---|---|---|---|---|---|
| AgentCore Harness with a KB tool | The fixed sequence: a model decides when to retrieve | The Gateway KB tool supports only a Managed KB [1], so our KB needs a custom tool Lambda. The model can answer without retrieving, and citations pass through the model. Gates, cap and audit must stay in a Lambda in front. Bedrock sessions become Harness memory. | 39 to 84 USD (2 to 4 model calls), against 31 today | Harness GA July 2026, in Ireland [2][3] | 1 to 2 weeks (estimate). Moderate: config exports to Strands [3] | Not now. Reopen with the D-142 trigger |
| AgentCore Runtime | The Lambda as host | Nothing gained for a request-response call. Adds a container and SigV4 or OAuth inbound | About the same as today | Ireland [2] | Days. Low | Not now. Reopen if we adopt an agent framework |
| AgentCore Memory | The `RetrieveAndGenerate` `sessionId` (D-120) | A new store of user questions and answers (a new entry in the data-flow inventory). 12 KB billed minimum per event [4] | Under 0.10 USD | Ireland [2]; Memory cross-Region row not read [VERIFY] | Days. Moderate | Not now. Reopen if a thread must survive a page reload |
| AgentCore Evaluations | Part of `eval/judge.py` and the eval-runner | Nothing in the answer path. Needs OpenTelemetry spans from the Lambda or hand-built spans [5] | Custom judge 1.50 USD per 1,000 evaluations plus model tokens [4] | Built-in judges stay in EU Regions; a custom judge can use an `eu.` profile [6] | 1 to 2 day spike. Low | Optional spike in ticket 12 |
| AgentCore Identity | Nothing: Backstage signs employees in | No gain. Per-user tokens would need Backstage to issue JWTs | 0 | Ireland [2] | Low. Pointless alone | Not now |
| AgentCore Gateway and Policy | API Gateway, or a layer in front of it | It can front a plain REST API (HTTP passthrough target) [7]. Per-user limits need a per-user JWT claim or IAM principal, which Backstage does not send. Limits are eventually consistent, weak below about 1 request a second, and fail open [8][9]. "Connections" caps new connections per second, not questions in flight [9]. Policy guardrails cannot run the grounding check, which needs source, query and answer together [10] | Plus 0.08 USD | Ireland [11] | Days, plus a new identity provider. Moderate | Not now. Reopen if Backstage runs more than 1 replica, or an agent needs `/query` as an MCP tool |
| Managed KB, `Retrieve` + our Converse path | The vector store, the embeddings, maybe the exact lookup (hybrid search) | `RetrieveAndGenerate` does not work on a Managed KB [12], so Bedrock sessions and its built-in citation call go: we use our Converse path and send the history ourselves. No semantic chunking (ADR-0021) [13]. Gains hybrid search and a free managed reranker: ADR-0017 accepted risks 1 and 2 go away | 34 USD, plus 1 to 5 USD storage (0.2 to 1 GB of text) | Managed KB in eu-west-1 [14]; the Region of the managed embedding model and reranker is not documented [VERIFY]. Titan V2 can be used instead, without the managed reranker [13] | 1 to 2 weeks (estimate): new KB, full re-ingest, re-evaluation. Moderate: the index is not visible, the source stays in S3 | Spike 2 above |
| Managed KB, `AgenticRetrieveStream` | The 1-pass retrieval: a planner splits the question and searches again | Guardrails work only with a custom model and only `BLOCK`: ANONYMIZE fails validation [15], so our PII masking must run after the call. A variable number of model calls per question | 62 USD (3 planner turns, our own planner model) | As the row above; a custom planner can use an `eu.` profile [15] | As above, plus routing. As above | Only through the D-142 reopen trigger |

## Cost at 25 users

Unit prices: AWS Price List API, eu-west-1, read 2026-11-25. Claude Haiku 4.5 on the `eu.` profile:
1.10 USD per million input tokens, 5.50 per million output (10 % above the global profile). Guardrail
content filter 0.00015 USD per text unit; PII and contextual grounding 0.0001 USD each. Managed KB:
`Retrieve` 0.001 USD a query, agentic 0.004 USD a query, storage 5.00 USD a GB-month. AgentCore Gateway
0.000005 USD an invocation; Policy 0.000025 USD a request. S3 Vectors storage 0.06 USD a GB-month.

Assumptions, not measured (the dev corpus is empty): 12 chunks of about 450 tokens, a 300-token prompt,
a 400-token answer, 25 text units for the grounding check, a 512 MB Lambda for 6 s. Harness: a 1,000-token
system and tool prompt per call. *Corrected later the same day:* AWS says the built-in tool set adds about
3,000 tokens per model request; with 3,000 the Harness rows are 51.19 and 108.66 USD a month (1.6 to 3.5 times
today). The audit of every assumption is in [why-not-x-and-aws-samples-2026-11-25.md](why-not-x-and-aws-samples-2026-11-25.md).
The effort figures on this page are the chief's estimates, not sourced. Script output, in USD:

| Option | Per question | 2,750 a month (expected) | 3,750 a month (cap ceiling) |
|---|---|---|---|
| Today, `RetrieveAndGenerate` | 0.0114 | 31.44 | 42.87 |
| Harness, 2 model calls | 0.0142 | 39.09 | 53.30 |
| Harness, 4 model calls | 0.0307 | 84.46 | 115.18 |
| Managed KB, `Retrieve` + Converse | 0.0124 | 34.18 | 46.61 |
| Managed KB, agentic, own planner | 0.0227 | 62.37 | 85.05 |
| Gateway and Policy in front of today | 0.0115 | 31.52 | 42.98 |

The model is about 75 % of today's cost; the grounding check about 22 %.
At the expected load, no option adds more than about 53 USD a month. Cost does not decide between today and a Managed KB. It does
count against an agent loop: 1.2 to 2.7 times today, and the cost per question is no longer fixed.
The `DEPLOYER.md` rule of thumb (0.07 USD a question) is about 6 times this estimate: it is safe for the
budget, and it is worth measuring after real use.

## What each option does to the 6 things we must keep

| Must keep | Harness | Gateway and Policy | Managed KB `Retrieve` | Managed KB agentic |
|---|---|---|---|---|
| Citations | Rework: the model must pass them through | Keep | Rework: map `Retrieve` metadata to links | Keep: citation spans [15] |
| 1 grounding gate on every answer | Keep only with a Lambda after the loop | Keep (in the Lambda) | Keep | Keep, after the call |
| Freshness gate | Keep, in a Lambda in front | Keep | Keep | Keep |
| PII masking (ANONYMIZE) | Keep: Harness takes `guardrailConfig` per model call [16] | Keep | Keep, on Converse | Lose inside the call; mask after it |
| Daily cap of questions | Keep, but 1 question is several model calls | Keep | Keep | Keep, but 1 question is several model calls |
| Audit record per request | Keep, in the Lambda | Keep | Keep | Keep |

## Where this page disagrees with the agent-written records

1. **ADR-0017 ("Why") and D-142 reason 1 make cost the reason against a Managed KB.** At 25 users the
   difference is about 3 to 8 USD a month. `Retrieve` costs 0.001 USD a query today, not the 0.006 USD
   that ADR-0017 used. The reasons that hold are different: `RetrieveAndGenerate` (and its sessions) does
   not work on a Managed KB, semantic chunking is not offered, the Region of the managed models is not
   documented, and the move is a replacement that only the golden set can judge. The ADR-0017 amendment
   of 2026-11-18 already says that risks 1 and 2 are gaps a Managed KB does not have. Proposed: an ADR-0017
   amendment that replaces "cost" with these reasons, and names spike 2 as the way to reopen.
   The owner asked (2026-11-25) whether a Managed KB rules out our S3 vector bucket. It does: Bedrock
   manages the Managed KB's data store, and the customer chooses no vector store [18]. That is the real
   trade. Owning the store gives a visible index, semantic chunking, an embedding model that runs in
   eu-west-1, and `RetrieveAndGenerate` with sessions. The Managed KB gives hybrid search, a reranker and
   less to run.
2. **The AgentCore fit page says "Gateway limits traffic to agent tools, not to our REST API".** That is
   out of date: HTTP passthrough targets (release notes, July 2026) front any HTTP API [7]. The reason not
   to use Gateway is the per-user identity it needs and limits that are approximate and fail open.
3. **The AgentCore fit page says no guardrail setting is listed for Harness.** The Harness guide documents
   `guardrailConfig` for every model request [16].
4. **Agreed with D-142** on the facts: `AgenticRetrieveStream` needs a Managed KB and rejects ANONYMIZE [15],
   and a loop makes the cost per question variable (D-53). D-142's reason 1 should rest on those facts,
   not on cost. "No evidence of need" stays true: the golden set has no approved answers.
5. **Q&A 13 says hybrid search exists only on RDS, OpenSearch Serverless and MongoDB Atlas.** A Managed KB
   now has hybrid search always on [13]. Not changed here; the owner decides.
6. **Watch item.** AWS now defaults new RAG work to a Managed KB, and new features ship there first:
   agentic retrieval, the Gateway KB tool [1], native connectors. We use S3 data sources only, so nothing
   breaks today. Agent 3 reports that new Confluence and web connectors cannot be created on a vector
   KB after 2026-09-30 [VERIFY]; the SDK reference calls that connector "preview" [17].

## Sources (all read 2026-11-25 unless a date is given)

- [1] Connect to your knowledge base through AgentCore Gateway ("supported only for managed knowledge bases"): https://docs.aws.amazon.com/bedrock/latest/userguide/kb-gateway-target.html
- [2] AgentCore supported Regions: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agentcore-regions.html
- [3] AgentCore release notes (Harness GA July 2026, HTTP passthrough July 2026, rate limits August 2026, Policy GA March 2026): https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/release-notes.html; AgentCore Harness vs Runtime: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/harness-vs-runtime.html
- [4] AgentCore pricing: https://aws.amazon.com/bedrock/agentcore/pricing/; eu-west-1 rates from the AWS Price List API, service code `AmazonBedrockAgentCore`
- [5] Evaluate API: https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_Evaluate.html; Evaluations guide: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/evaluations.html
- [6] Evaluations cross-Region inference: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/evaluations-cross-region-inference.html; custom evaluators: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/custom-evaluators.html
- [7] HTTP passthrough targets: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-http-passthrough.html; inbound authorization: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-inbound-auth.html
- [8] Rate limit enforcement: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-rate-limits-enforcement.html
- [9] AWS ML blog, "Configure rate limits for AI traffic on AgentCore gateway" (2026-08-06): https://aws.amazon.com/blogs/machine-learning/configure-rate-limits-for-ai-traffic-on-agentcore-gateway/; release notes [3], "Connections: cap the rate of new connections opened per second"
- [10] Guardrails in policies: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/policy-guardrails-in-policies.html
- [11] AgentCore endpoints and quotas: https://docs.aws.amazon.com/general/latest/gr/bedrock_agentcore.html
- [12] `RetrieveAndGenerate` API reference ("cannot be used with managed knowledge bases"): https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerate.html
- [13] Create a managed knowledge base: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-create.html; AWS ML blog, "Migrate to Amazon Bedrock Managed Knowledge Base with your coding agent" (about 2026-11-03): https://aws.amazon.com/blogs/machine-learning/migrate-to-amazon-bedrock-managed-knowledge-base-with-your-coding-agent/
- [14] Managed KB supported Regions: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-regions.html
- [15] Use agentic retrieval: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-agentic-retrieve.html; AWS ML blog, "Agentic retrieval for Amazon Bedrock Managed Knowledge Base" (date not shown): https://aws.amazon.com/blogs/machine-learning/agentic-retrieval-for-amazon-bedrock-managed-knowledge-base/
- [16] Harness models and instructions, "Apply Amazon Bedrock Guardrails": https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/harness-models.html
- [17] boto3 `DataSourceConfiguration` ("Confluence data source connector for self-managed knowledge bases is in preview"): https://docs.aws.amazon.com/sdk-for-python/v4/reference/clients/bedrock-agent/structures/DataSourceConfiguration/
- [18] Build a managed knowledge base, "Bedrock Managed vs Customer-managed Knowledge Bases" (data store "Managed completely by Bedrock"): https://docs.aws.amazon.com/bedrock/latest/userguide/kb-build-managed.html
- Prices: AWS Price List API, eu-west-1, service codes `AmazonBedrockFoundationModels`, `AmazonBedrock`, `AmazonBedrockAgentCore`, `AmazonS3`, `AWSLambda`, `AmazonApiGateway`.
- Repo: ADR-0017, D-53, D-100, D-120, D-127, D-142, ADR-0021, [agentcore-fit-2026-11-25.md](agentcore-fit-2026-11-25.md).
