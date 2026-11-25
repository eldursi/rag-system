# 75 — Record the cost of each request in the audit record (owner liked the idea 2026-11-25)

Status: needs-info
Blocked by: none
Plan row: owner decision 2026-11-25 (D-150); idea 6 of `docs/research/why-not-x-and-aws-samples-2026-11-25.md`
Spec: ../spec.md (Cost)

## What to build
Add the cost of each request to the 1 audit record per request (`src/modules/serving/handler.ts` `writeAudit`),
as `aws-samples/sample-agent-platform-with-agentcore` keeps a cost ledger (README, decision 4, read 2026-11-25).

## Research first (facts found 2026-11-25)
- `RetrieveAndGenerate` returns no token counts: its response has only `citations`, `guardrailAction`, `output`
  and `sessionId` (https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerate.html,
  read 2026-11-25). So the model tokens per request are not in the response.
- `ApplyGuardrail` does return its usage (`contextualGroundingPolicyUnits` and the others): measured in dev on
  2026-11-25 (11 units for a 10,000-character source).
- Options to research for the model tokens: the Converse path (`generationPath=converse`, D-100) returns `usage`;
  Bedrock model invocation logging records tokens per request but also logs prompts (personal data, rule on
  PII); CloudWatch metrics per application inference profile (D-107) give totals, not per request; an estimate
  from character counts. Pick 1 with the owner.

## Done when
- [ ] Research note with the chosen source of model tokens and its sources.
- [ ] The audit record carries guardrail units and (by the chosen method) model tokens and a USD estimate;
      unit prices come from configuration, not code; tests first; green checkpoint.
- [ ] The dashboard shows cost per day from the audit records.

## Comments
- 2026-11-25 (research): `docs/research/cost-per-request-2026-11-25.md`. New fact: CloudTrail management events already carry the token counts of the model calls inside `RetrieveAndGenerate` (no prompt text, no request id). CloudWatch has token totals per application inference profile. Measured on the sample corpus: about 0.007 USD a question. Owner picks 1 of 3 choices; proposal: choice 1 (exact units of our own calls in the audit record; the daily cost on the dashboard from CloudWatch metrics). Choice 1 changes the 3rd Done-when line: the daily cost comes from CloudWatch, not from the audit records.
- 2026-11-25 (evening, D-153): owner chose the widget. Built: model cost per day and per answered question, guardrail units as counts; prices in `deployment/unit-prices.json`. Not deployed. Done-when line 3 changes: the daily cost comes from CloudWatch metrics.
