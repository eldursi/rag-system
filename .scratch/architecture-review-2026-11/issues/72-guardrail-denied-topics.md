# 72 — Denied topics in the input-output guardrail (owner decides the topics)

Status: needs-info
Blocked by: none
Plan row: AWS Well-Architected Generative AI Lens, scenario "SMB/DB knowledge worker co-pilot", section "Mitigation strategies and design implications" (read 2026-11-25)
Spec: ../spec.md (Guardrails)

## What to build
A denied topic is a Bedrock Guardrails policy that blocks a whole subject, for example legal
advice. The Generative AI Lens says: "Configure explicit scope boundaries for prohibited response
categories including legal advice, financial projections, and personnel decisions"
(https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/smbdb-knowledge-worker-co-pilot.html).

Our input-output guardrail (`infra/constructs/query-api-construct.ts`) has content filters, a
prompt-attack filter and PII masking, but no `topicPolicyConfig`. So nothing stops an answer that
reads like legal advice or a personnel decision when the corpus happens to contain related text.

1. Owner step: choose the topics, write 1 definition per topic and 2 to 5 example phrases, and
   choose input, output or both.
2. Code step: add `topicPolicyConfig` to the input-output guardrail; include the topics in the
   guardrail version fingerprint (D-125 covers the filters the same way), so a change publishes a
   new guardrail version.
3. Test step: add golden-set cases (ticket 13) that must still answer, for example "what is the
   leave policy?", next to cases that must be blocked.

## Risks
- A loose topic over-blocks. "Personnel decisions" can catch normal HR policy questions that the
  corpus is meant to answer.
- A blocked answer must keep a contract error kind and a clear message, not a generic failure.
- Cost per checked text unit for denied topics: `[VERIFY]` on the Amazon Bedrock pricing page.

## Done when
- [ ] The owner records the topics, definitions, examples and direction in this ticket.
- [ ] The guardrail has the topics; the fingerprint test covers them; a synth test pins them.
- [ ] Golden-set cases show the topics block what they should and nothing else.
- [ ] Decision log entry; `docs/system/failure-modes.md` and `docs/RUNBOOK.md` updated if a new refusal path appears.

## Comments
- 2026-11-25: filed after a review of the Generative AI Lens scenario (owner asked "anything useful to take from here?").
