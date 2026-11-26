# 68 — Tighten the query role, and decide the output content filters

Status: ready-for-human (built, D-164; open: the dev deploy smoke test, deployer)
Blocked by: none
Plan row: AWS best-practices check 2026-11-18 (`docs/aws-best-practices-2026-11-18.md`), section 4 item 5; rows SEC03-BP01, GENSEC01, GENSEC02
Spec: ../spec.md (Implementation Decisions)

## What to build
1. **Model ARN wildcard.** The Bedrock statement on the query role allows
   `arn:aws:bedrock:*::foundation-model/*` (`infra/constructs/query-api-construct.ts`, the statement
   that lists the knowledge base and the guardrails). Replace the `*` Region with the 6 EU Regions
   the `eu.` profile routes to (eu-north-1, eu-west-3, eu-south-1, eu-south-2, eu-west-1,
   eu-central-1; read live on 2026-11-18). Derive the list from 1 constant next to
   `assertEuModelArn` (`infra/config.ts`), so it cannot drift. `[VERIFY]` whether the query role
   also needs the embedding model for `Retrieve` and `RetrieveAndGenerate`, or whether the
   Knowledge Base role covers it. Test in dev before production.
2. **`dynamodb:Scan`.** It comes from `grantReadData` on the exact table and the freshness table
   (`query-api-construct.ts`). A grep of `src/` on 2026-11-18 (`new <Name>Command`, tests
   excluded) found these DynamoDB commands only: `BatchGetCommand`, `PutCommand`,
   `TransactWriteCommand`. No code path calls `ScanCommand` or `QueryCommand`. Replace
   `grantReadData` on those 2 tables with an explicit `GetItem` and `BatchGetItem` statement. Pin
   it in `tests/fitness/query-api-iam.fitness.test.ts`.
3. **Knowledge Base trust policy.** Add `aws:SourceArn` (the Knowledge Base ARN) next to the
   existing `aws:SourceAccount` (`infra/constructs/s3-vectors-kb-construct.ts`).
4. **Output content filters.** Live: every content filter of the input-output guardrail has
   `outputStrength: NONE`. D-99 chose this on purpose: content filters check the question; the
   answer gets PII masking only. That choice stands until the owner decides otherwise:
   - Answers come only from approved, employee-readable pages (ADR-0010).
   - The grounding check already refuses answers that the passages do not support (D-49).
   - An output filter can block a correct answer that quotes a page about, for example, a security
     incident.

   The alternative is `MEDIUM` on output in a new guardrail version. Record the choice in a
   decision-log entry either way. If filters are turned on, add the golden-set result.

## Done when
- [x] Fitness tests pin the EU Region list on `foundation-model` ARNs and the absence of `dynamodb:Scan` on the query role.
- [x] The trust policy has `aws:SourceArn`, with a test (done by D-144, `infra/constructs/s3-vectors-kb-construct.ts:104`).
- [ ] A dev deploy answers a question after the change (smoke test).
- [x] Decision-log entry: the output-filter choice, with alternatives.

## Comments
- 2026-11-18: filed from the best-practices check.
- 2026-11-26 (owner): item 4 "Keep NONE". The output content filters stay `NONE` (D-99); D-125 changed
  only the input filters. Record it in the decision-log entry with the alternatives. Owner cleared items 1
  and 2 to build now.
