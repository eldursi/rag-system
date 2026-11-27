# Generative AI Lens, "knowledge worker co-pilot" scenario: what applies to us (2026-11-25)

> **Closed: no decision rests on this page. The outcomes are in the decision log.** This page is an archived record.

Owner question (2026-11-25): "Anything useful to take from here?"
Source: AWS Well-Architected Generative AI Lens, scenario "SMB/DB knowledge worker co-pilot"
(https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/smbdb-knowledge-worker-co-pilot.html),
read in full on 2026-11-25. This page is a dated record. The earlier lens-wide review is
`genai-lens-review-2026-11-19.md` (internal, not published).

## Verdict

The scenario describes a larger system than ours: an agent framework, long-term user and organisation
memory, 3 processing modes, structured data through SQL, and per-user permissions through Amazon Kendra.
1 idea is new for us (denied topics, ticket 72). 1 is worth knowing (a smaller embedding size).
Most of the rest we already do, or it does not apply.

## New for us

| Idea from the scenario | Our state | Action |
|---|---|---|
| "Configure explicit scope boundaries for prohibited response categories including legal advice, financial projections, and personnel decisions." | The input-output guardrail has content filters, a prompt-attack filter and PII masking, but no `topicPolicyConfig` (`infra/constructs/query-api-construct.ts`). | Ticket 72 (`.scratch/architecture-review-2026-11/issues/72-guardrail-denied-topics.md`), needs the owner's topics. Risk: a loose "personnel" topic blocks normal HR policy questions. |

## Worth knowing

- "Amazon Titan Text Embeddings v2 provides excellent cost-effectiveness with minimal accuracy loss at
  reduced dimensions." We use 1024 dimensions. A change replaces the vector index (a one-way door,
  AGENTS.md), and the dev corpus is empty now, so it is cheapest to change now. We have no approved
  golden set to measure the loss, so we do not change it blind. It belongs with ticket 14 (model choice
  by measurement).
- The scenario says semantic chunking costs 30 to 50 % more to process than fixed-size chunking. We chose
  semantic chunking (ADR-0021, D-128); this is a cost note, not a reason to change.

## Already done

| Scenario advice | Where we do it |
|---|---|
| Require source attribution for factual claims | Every answer cites its sources, or it is a Refusal (ADR-0008, `AnswerPolicy.finalise`). |
| Confidence scoring and uncertainty communication | The grounding check turns a weak answer into a Refusal (ADR-0008). |
| Input validation for prompt injection | Prompt-attack filter at `HIGH` on input (`PROMPT_ATTACK_STRENGTH`). |
| Audit trails | 1 audit record per request in `/rag/audit-retrieval` (D-108). |
| Managed services over custom development | Bedrock Knowledge Base, S3 Vectors, Step Functions, managed guardrails (ADR-0017). |
| Multi-AZ as the baseline | Every part is a managed, Regional service. |
| Backups | Point-in-time recovery on the retained DynamoDB tables (`pointInTimeRecoverySpecification` in both stacks); the corpus bucket is versioned; the vector index can be rebuilt from the corpus. |
| Cost controls from the first deploy | Daily cap, monthly budget with kill switch, Cost Anomaly Detection (ADR-0007, D-84). |
| User-facing monitoring | Dashboard and alarms from the audit record and the query Lambda (`ObservabilityConstruct`). |

## Does not apply

- **Amazon Kendra GenAI Index as the primary approach.** Amazon Kendra "is no longer open to new
  customers" (https://docs.aws.amazon.com/kendra/latest/dg/kendra-availability-change.html, read
  2026-11-25; the date given is 2026-07-30). The scenario is out of date on this point. Our
  `docs/system/alternatives-and-cost.md` already records it.
- **Permission-aware synthesis across sources.** Our corpus is only pages that every employee can read
  (ADR-0010), so cross-source correlation cannot reveal anything a user cannot read directly.
- **An agent framework, processing modes and intelligent prompt routing.** No agent loop (D-142), no
  LangChain (AGENTS.md rule 11), 1 answer lane (D-53). Haiku is already the cheapest model.
- **Long-term user and organisation memory.** The scenario itself warns that wrong facts spread through
  it and "contamination recovery may not be possible without intelligence loss".
- **Structured data and SQL generation.** We have no structured sources.
- **Cognito, AppSync, Amplify.** Backstage is our UI and our sign-in (ADR-0019, ADR-0020).
