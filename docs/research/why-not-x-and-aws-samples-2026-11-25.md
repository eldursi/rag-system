# Why not X? Frameworks, AgentCore Gateway, recent AWS services and aws-samples patterns (2026-11-25)

Owner request (2026-11-25): answer the architecture questions a reviewer will ask ("why not Strands?",
"why not LangChain?", "why not AgentCore Gateway?"), list recent AWS and non-AWS services that could help,
take ideas from https://github.com/orgs/aws-samples/repositories, and support every claim with a source.
This page is a dated record. It follows [why-not-native-aws-2026-11-25.md](why-not-native-aws-2026-11-25.md).

**Method.** 4 research agents worked in parallel, each with the system facts and none of our verdicts:
(1) the aws-samples AgentCore platforms, (2) the aws-samples chatbot and RAG samples, (3) frameworks and
non-AWS products, (4) the strongest case for AgentCore Gateway and recent AWS launches. The chief of staff
then re-checked the claims that change a decision (marked **checked** below) in the AWS docs, the AWS
regional availability API, the Backstage release notes and the dev account. `[VERIFY]` marks a claim no one proved.

## Owner decisions on 2026-11-25

1. **Managed Knowledge Base: closed.** The vector store must be our own S3 vector bucket. A Managed KB keeps
   a data store "managed completely by Bedrock" (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-build-managed.html,
   **checked**). No Managed KB spike. ([D-149](../decision-log.md#d-149))
2. **AgentCore Evaluations: adopt.** Ticket 73. The owner is not convinced that "no AgentCore" is right.
3. **AgentCore Gateway: later.** The owner first ruled out MCP (D-149), then narrowed it: our own MCP server is
   allowed; MCP servers written by others are not ([D-152](../decision-log.md#d-152)). The case below is a later
   option (ticket 76), not MVP.
4. **Amazon Q Business: no** (owner: "I don't want Q Business"; also closed to new customers).

## Why not X? (1 line per option, for the talk)

| Option | Verdict | The answer | Source |
|---|---|---|---|
| Strands Agents | No now | Strands is for tool-using agents. Our flow is fixed code with 1 model call; a Strands "workflow" is plain code that calls agents, so it would only wrap what we have. TypeScript SDK 1.0 since 2026-04-30. | https://strandsagents.com/docs/user-guide/sdk/multi-agent/workflow/index.md; https://strandsagents.com/blog/strands-agents-typescript-v1/ |
| LangChain, LangGraph | No | It would wrap 1 Bedrock call in 3 packages (`langchain`, `langchain-aws`, `langgraph`) and still leave the cap, the grounding check and the audit to us. That fails the test in AGENTS.md rule 11: a library earns its place when it removes more code than it adds. The owner removed the explicit ban (D-151): LangChain is judged by that test like any library. | https://docs.langchain.com/oss/python/integrations/providers/aws |
| LlamaIndex, Haystack | No | Their strength is parsing and retrieval pipelines; the Bedrock KB does that inside our account. Haystack is Python; our query path is TypeScript `[VERIFY]`. | https://developers.llamaindex.ai/llamaparse/general/regions/ |
| Bedrock Agents (classic) | No | Maintenance mode, closed to new customers; AWS points new agent work to AgentCore. | https://docs.aws.amazon.com/bedrock/latest/userguide/agents-classic-maintenance-mode.html |
| AgentCore Harness or Runtime | Not now | An agent loop costs 1.2 to 3.5 times today per question (see the assumptions audit) and makes the cost per question variable. | [why-not-native-aws-2026-11-25.md](why-not-native-aws-2026-11-25.md) |
| Managed Knowledge Base | Closed | The owner needs the store to be our S3 vector bucket. | Owner decision 1 above |
| Amazon Q Business | No (owner) | The owner does not want it, and it is "no longer open to new customers" (**checked**). | https://docs.aws.amazon.com/amazonq/latest/qbusiness-ug/qbusiness-availability-change.html |
| Amazon Quick | Watch | A per-user product with its own UI, not our Backstage experience. It runs in Ireland, but web search in Chat makes cross-Region calls. No GitLab connector found `[VERIFY]`. | https://docs.aws.amazon.com/quicksuite/latest/userguide/integrations-cris.html |
| Atlassian Rovo | No | Rovo pins stored data in a region, but Atlassian does not document EU-only AI processing `[VERIFY]`. Its GitLab connector is SaaS-only. | https://support.atlassian.com/organization-administration/docs/connect-gitlab-to-rovo/ |
| GitLab Duo | No | GitLab's own docs say the multi-region AI gateway does not guarantee a region. It covers GitLab, not Confluence. | https://docs.gitlab.com/administration/gitlab_duo/gateway/ |
| Glean | No | Default tenant region is the US; no EU-only inference statement found `[VERIFY]`. | https://docs.glean.com/get-started/prepare/self-hosted-deployment/gcp/supported-gcp-regions |
| Spotify AiKA, Roadie | No | They need Spotify Portal or Roadie's hosted Backstage, not our own host. | https://backstage.spotify.com/docs/portal/core-features-and-plugins/aika/data-flow; https://roadie.io/docs/details/roadie-mcp |
| OpenSearch Serverless | No | Always-on compute (the cost the owner wants to avoid). It is the only Bedrock KB store with `HYBRID` search (**checked**). | https://docs.aws.amazon.com/sdk-for-ruby/v3/api/Aws/BedrockAgentRuntime/Types/KnowledgeBaseVectorSearchConfiguration.html |
| Aurora pgvector, Pinecone | No | A database to run for a small corpus; Pinecone is outside our account and no EU setup was verified. | https://docs.aws.amazon.com/prescriptive-guidance/latest/choosing-an-aws-vector-database-for-rag-use-cases/vector-db-comparison.html |
| Ragas, DeepEval, promptfoo, Langfuse, Phoenix | Not now | AgentCore Evaluations (adopted) gives a judge inside AWS in eu-west-1. promptfoo is being acquired by OpenAI (2026-03-09). Langfuse Cloud has an Ireland region if we ever need traces outside CloudWatch. | https://openai.com/index/openai-to-acquire-promptfoo/; https://langfuse.com/resources/engineering/langfuse-eu-data-residency-gdpr |

## The case for AgentCore Gateway (a later option: our own MCP is allowed, D-152)

**The use case.** Engineers' coding agents (for example Claude Code or Kiro) or Amazon Quick call "ask the
docs" as an MCP tool. MCP (Model Context Protocol) is the standard way an agent discovers and calls a tool.

- **How.** An API Gateway stage target turns `POST /query` into 1 MCP tool. The call still runs our Lambda,
  so the grounding check, PII masking, daily cap, kill switch and audit record all apply
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-api-gateway.html).
  The Gateway's own Knowledge Base tool does not fit: it accepts only a Managed KB (**checked**,
  https://docs.aws.amazon.com/bedrock/latest/userguide/kb-gateway-target.html).
- **What it adds.** Per-user identity from a JWT (`$.context.jwt.sub`), per-user request-rate limits at no
  extra charge, and traces in CloudWatch, all without our code
  (https://aws.amazon.com/blogs/machine-learning/configure-rate-limits-for-ai-traffic-on-agentcore-gateway/).
- **Cost.** 0.005 USD per 1,000 tool calls (AWS Price List API, eu-west-1, **checked**): under 0.10 USD a month.
- **EU.** Gateway, Identity, Policy and Evaluations are in eu-west-1 (**checked** with the regional availability API).

**What decides it (owner questions).**
1. A named consumer: which coding agent or other agent would call it? Without one, the Gateway serves nobody.
2. An OIDC identity provider (for example Entra ID or Okta) that issues per-user tokens. Gateway inbound auth
   is a JWT or IAM SigV4 (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-inbound-auth.html).
   Without an IdP, there is no per-user identity, and the main gain goes.

**Risks.**
- 2 front doors: in mode `none`, the REST API stays open and bypasses every Gateway control.
- Our `x-rag-proxy-secret` header: an HTTP passthrough target's `API_KEY` outbound auth injects a stored key "into
  outbound requests as a specified request header" (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-http-passthrough.html,
  **checked** 2026-11-25). Passing the JWT user into `x-rag-user` is still `[VERIFY]` (an interceptor Lambda may be needed).
- Gateway limits are approximate and fail open (**checked**, release notes); the Backstage limits stay.

**A cheaper alternative.** The Backstage Actions Registry and the `mcp-actions` backend expose a Backstage action
as an MCP tool, with Backstage auth, since Backstage 1.40 (our host is 1.51). The 1.40 notes call it "alpha" and
"highly experimental" (**checked**, https://github.com/backstage/backstage/blob/master/docs/releases/v1.40.0.md).
On a legacy-frontend host only static tokens fit, which gives a service identity, not a per-user one
(https://backstage.io/docs/ai/mcp-actions). No AWS resource, no IdP project.

**Smallest pilot (when both answers exist).** In dev: 1 Gateway with a JWT authorizer, 1 API Gateway stage
target for `POST /query`, a rate limit on `$.context.jwt.sub`, 1 coding agent, 20 golden-set questions through
MCP compared with the REST answers. Rollback: delete the Gateway and its target; the REST API is unchanged.

## Recent AWS services and features

| Service or feature | Date | eu-west-1 | Use here | Verdict |
|---|---|---|---|---|
| AgentCore Evaluations | GA 2026-03 | Yes (**checked**: `Evaluate`, `CreateEvaluator`, `CreateOnlineEvaluationConfig`) | Judge the golden set and sample live answers | **Adopt** (owner), ticket 73 |
| Guardrails contextual grounding, Standard tier | 2026-10 | Ireland named | Fewer false refusals on follow-ups. Our code already has `guardrailTier=standard` (D-99) | Spike on the golden set |
| CloudWatch generative AI observability | GA 2025-10 | Ireland named | Model and KB traces in 1 console view; no code | Adopt when it helps |
| Claude Haiku 5.5 | model card read 2026-11-25 | `eu.` profile `[VERIFY]` | Possible quality gain; models are configuration (rule 2) | Spike on the golden set |
| S3 Vectors hybrid search | 2026-11 | `[VERIFY]` | BM25 plus vectors for identifiers. Bedrock says `HYBRID` works only on OpenSearch Serverless (**checked**), so our KB does not get it | Watch |
| API Gateway REST and Lambda response streaming | 2025-11, 2026-04 | Yes | Faster first words. Our grounding check runs after generation, so a streamed draft could later become a refusal | Not now (design question) |
| Bedrock prompt caching, 1-hour TTL | 2026-01 | Yes | `RetrieveAndGenerate` owns the prompt, so we cannot place a cache point | No |
| Lambda durable functions | GA 2025-12 | Yes | Could replace Step Functions for sync; ours works and has alarms | No |
| Bedrock service tiers (Priority, Flex) | 2025-11 | `[VERIFY]` | The launch list names no Claude model | No |
| Guardrails automated reasoning checks | 2025-08 | Ireland named | Needs formal rules; our corpus is free text | No |
| AWS MCP Server | Ireland 2026-10 | Yes | Helps engineers operate AWS, not answer questions | Outside this system |

Sources: AgentCore release notes https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/release-notes.html;
https://aws.amazon.com/about-aws/whats-new/2026/10/bedrock-guardrails-grounding-standard/;
https://aws.amazon.com/about-aws/whats-new/2025/10/generative-ai-observability-amazon-cloudwatch/;
https://aws.amazon.com/about-aws/whats-new/2026/11/s3-vectors-hybrid-search/;
https://aws.amazon.com/about-aws/whats-new/2025/11/api-gateway-response-streaming-rest-apis/;
https://aws.amazon.com/about-aws/whats-new/2026/01/amazon-bedrock-one-hour-duration-prompt-caching/;
https://aws.amazon.com/about-aws/whats-new/2025/12/lambda-durable-functions-14-additional-regions/;
https://aws.amazon.com/about-aws/whats-new/2025/11/amazon-bedrock-priority-flex-inference-service-tiers/;
https://aws.amazon.com/about-aws/whats-new/2025/08/automated-reasoning-checks-amazon-bedrock-guardrails/;
https://aws.amazon.com/about-aws/whats-new/2026/10/aws-mcp-server-six-additional-regions/;
https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-5-5.html (all read 2026-11-25).

## What aws-samples teaches us

Most samples say they are demos or not for production. Say "we follow the AWS sample pattern", not "AWS recommends".

**We already do what the samples do.**
- A Bedrock KB with a metadata sidecar per file, and a scheduled Confluence sync to S3:
  `sample-bedrock-kb-confluence-ingestion` (`src/ckn_ingestion/metadata_enricher.py`).
- 1 governed pipeline with a daily quota and a kill switch: `sample-agent-platform-with-agentcore` (README, decision 4).
- API Gateway, then a Lambda, then the managed service by IAM, so no user token reaches Bedrock:
  `sample-ai-agent-architectures-agentcore` (iteration 2).
- A sync lock against overlapping runs (our Source Lock, D-70). The Confluence sample lists the missing lock as
  its finding F1 (`BACKLOG.md`): runs of 24 to 47 hours overlapped and polluted the index.
- Thumbs feedback per answer: `bedrock-chat` (`frontend/src/hooks/useFeedbackApi.ts`).
- No agent loop: the samples that run one call themselves POC, sample or non-production in their READMEs.

**Ideas worth taking, in order.**

| # | Idea | Sample file | Effort | Note |
|---|---|---|---|---|
| 1 | Score retrieval and answer separately (source precision, coverage, groundedness), with a diagnosis table | `sample-eval-first-building-enterprise-agents-with-agentcore`: `evaluators/`, README | Low to medium | Fold into ticket 73 |
| 2 | Calibrate the judge against about 30 hand labels (Cohen's kappa) and keep a sealed holdout | `sample-agentcore-launchpad`: `docs/agent-dlc-design.md` | Low | Fold into tickets 13 and 73 |
| 3 | Feedback with a category ("not correct", "outdated", "missing source") and a comment, reviewed weekly | `bedrock-chat`: `frontend/src/components/DialogFeedback.tsx`, `docs/ADMINISTRATOR.md` | Low | Extends `POST /feedback` |
| 4 | Source cards with title and excerpt, not only the link | `sample-bedrock-kb-chat-widget`: `packages/kb-chat-reference-backend/src/bedrockToKBChatEvents.ts` | Low | Changes owner decision D-119: owner question |
| 5 | A model-swap regression gate: old and new model on the golden set, scored and tiered | `sample-bedrock-knowledge-base-drift-detection`: `evaluate.py`, `stats.py` | Medium | Useful before any Haiku 5.5 switch |
| 6 | Cost of each request in the audit record | `sample-agent-platform-with-agentcore` (README, ledger) | Low | Token counts are already in the response |
| 7 | IAM deny of model calls without a guardrail id, as a backstop to the single gate | `sample-agentcore-enterprise-platform`: `docs/SECURITY_CONTROLS.md` 6b | Medium | The condition key covers Converse and InvokeModel; `RetrieveAndGenerate` is `[VERIFY]` (https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-permissions-id.html) |
| 8 | Streamed answers (NDJSON over HTTP) | `sample-bedrock-kb-chat-widget`: `docs/architecture.md` | Medium | Conflicts with the grounding check after generation; needs a "checking" state |

**Patterns we should not copy.** `us.`/`global.` model IDs and us-east-1 defaults (EU only); agent loops and
prompt-only refusals ("say I don't know") instead of a grounding check; AgentCore Memory long-term records
(new personal data); a browser calling the agent directly with a JWT (bypasses the cap and audit);
OpenSearch Serverless and Aurora (always-on cost).

## Audit of the assumptions in the step 0 page

| Claim | Status | Evidence |
|---|---|---|
| 1 guardrail text unit = 1,000 characters, per policy | Proven | AWS ML blog, "Best practices for applying Amazon Bedrock Guardrails to code generation workflows" (read 2026-11-25) |
| The grounding check bills the source text too | **Measured** | Dev, 2026-11-25: `ApplyGuardrail` on the grounding guardrail with a 10,000-character source, a 53-character query and a 70-character answer reported `contextualGroundingPolicyUnits: 11` |
| Titan V2 embeddings run in eu-west-1 | **Proven** | `GetKnowledgeBase` (dev): embedding model `arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0`; `GetFoundationModel` in eu-west-1: `ON_DEMAND`, `ACTIVE` |
| A Managed KB has no semantic chunking | Proven | https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-create.html: default, fixed-size or no chunking |
| AgentCore Policy cannot run a grounding check | Proven | Policy supports 3 guardrail types: ContentFilter, PromptAttack, SensitiveInformation (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/policy-guardrails-in-policies.html) |
| AgentCore Memory bills at least 12 KB per event | Proven | https://aws.amazon.com/bedrock/agentcore/pricing/ |
| 12 retrieved chunks | Proven (configuration) | `deployment/production.json` `numberOfResults` 12 |
| About 450 tokens per chunk, a 300-token prompt, a 400-token answer | Estimate | Chunks are at most 512 tokens (ADR-0021). The dev corpus is empty, so nothing is measured. At 512 tokens the cost per question rises by less than 0.001 USD |
| Harness tool and system prompt of 1,000 tokens | **Corrected** | AWS says the recommended built-in tool set adds about 3,000 input tokens per model request (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/harness-tools.html). With 3,000 tokens a Harness costs 1.6 to 3.5 times today (51 to 109 USD a month at 2,750 questions); with 1,000, 1.2 to 2.7 times. Prompt caching would lower both |
| 5 questions per user a day; 22 working days | Assumption | DEPLOYER.md rule of thumb (owner, grill Q5); a calendar assumption. The cap bounds the worst case at 30 days |
| Corpus of 0.2 to 1 GB of text | Estimate | From the owner's working corpus assumption (grill Q3); not measured |
| Effort in days or weeks | Estimate | The chief's estimate; no source |
| "No AWS page states where the Managed KB's models run" | Reworded | 3 searches found none; the page now says "I found no AWS page that states it" |
| The Lambda runs about 6 s | Estimate | Code comment in `infra/constructs/query-api-construct.ts` (KB-3), marked `[VERIFY]` there; under 0.0001 USD a question either way |

## Owner follow-up (2026-11-25, D-150)

- **Adopted:** separate retrieval and answer scores, judge calibration (ticket 73), feedback category and
  comment (ticket 74), the cost of each request (ticket 75; `RetrieveAndGenerate` returns no token counts,
  https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerate.html, **checked**).
- **Later:** an MCP server for "ask the docs", through AgentCore Gateway or our own code (ticket 76; our own MCP is allowed, D-152).
- **Identity:** the company Backstage signs users in with Microsoft Entra ID, so an identity provider exists.
  Ticket 77 compares ways for the Backstage backend to prove itself to our API with Entra ID. The guest
  provider must be off in production: Backstage says it "should only ever be enabled for `development`"
  (https://backstage.io/docs/auth/guest/provider, **checked** in the Backstage repo).
- **AgentCore Gateway for today's Backstage path:** not MVP. Its only possible gain is as the Entra token check
  in ticket 77, through an HTTP passthrough target (not MCP).

## Other findings

- The dev account held a Managed KB `knowledge-base-quick-start-m5cow` (id `CKDTFJLGVE`), created 2026-06-21,
  with no data sources and no tags. No stack of ours created it. Deleted with the owner's approval (D-150).
- `deploy-dev.sh` reads `OPS_ALERT_EMAIL` only in the preflight. CDK reads the email only from
  `--context opsAlertEmail`, so a deploy with the variable alone deletes the alert subscription (seen in the
  preview of 2026-11-25). Not fixed.

## Sources

The URLs are in the tables and sections above, all read 2026-11-25 unless a date is given. Sample repositories:
https://github.com/aws-samples/ + `sample-agentcore-enterprise-platform`, `sample-agent-platform-with-agentcore`,
`sample-multi-agent-orchestration-chat-on-agentcore`, `sample-strands-agent-with-agentcore`,
`sample-amazon-bedrock-agentcore-prototype-to-production`, `sample-amazon-bedrock-agentcore-fullstack-webapp`,
`sample-ai-agent-architectures-agentcore`, `sample-eval-first-building-enterprise-agents-with-agentcore`,
`sample-agentcore-launchpad`, `bedrock-chat`, `aws-genai-llm-chatbot` (archived), `bedrock-claude-chatbot`,
`sample-agentic-chatbot-accelerator`, `sample-quicksight-chat-assistant`, `sample-bedrock-kb-chat-widget`,
`serverless-pdf-chat`, `francis-genai-rag-chatbot`, `sample-chatbot-with-confluence-documents`,
`sample-bedrock-kb-confluence-ingestion`, `sample-bedrock-knowledge-base-drift-detection`,
`sample-aiops-idp-backstage`, `sample-platform-engineering-foundations` (read with `gh`, not cloned or run).
