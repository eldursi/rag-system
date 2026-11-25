# 74 — Feedback with a category and a comment (owner liked the idea 2026-11-25)

Status: ready-for-agent
Blocked by: none
Plan row: owner decision 2026-11-25 (D-150); idea 3 of `docs/research/why-not-x-and-aws-samples-2026-11-25.md`
Spec: ../spec.md (Feedback)

## What to build
Today `POST /feedback` stores 1 thumbs verdict per answer (`src/modules/serving/feedback-handler.ts`,
`src/adapters/dynamo/dynamo-feedback.ts`). The AWS sample `aws-samples/bedrock-chat` adds a category
dropdown and a free comment (`frontend/src/components/DialogFeedback.tsx`, `frontend/src/hooks/useFeedbackApi.ts`,
read 2026-11-25), and its `docs/ADMINISTRATOR.md` describes a review of the results.

1. Owner step: confirm the category list. Proposal from the sample: "Not factually correct", "Outdated",
   "Missing source", "Other".
2. Contract: add optional `category` and `comment` to the feedback request in
   `contracts/query-response.contract.json` (or its feedback contract); cap the comment length.
3. Backend: validate and store them; mask PII in the comment with the same guardrail, or do not store free
   text (owner choice; `docs/system/data-flow-inventory.md` must name it).
4. UI: the thumbs-down opens the category and comment fields (`frontend/packages/rag-chat-ui`).
5. Review: a CloudWatch Logs Insights query that joins thumbs-down feedback to the audit record by request id.

## Done when
- [ ] Owner list of categories recorded.
- [ ] Contract, backend, UI and tests changed test-first; frontend line and green checkpoint pass.
- [ ] Data-flow inventory names the comment field and its retention.

## Comments
- 2026-11-25 (chief check): the comment already exists. `POST /feedback` accepts an optional `comment` of at most 2,000 characters (`src/modules/serving/feedback-handler.ts`), the store keeps it for 30 days, the UI shows a comment box on thumbs-down (`frontend/packages/rag-chat-ui/src/FeedbackControl.tsx`), and the feedback email includes it (D-124). So only `category` is new; steps 2 to 4 shrink to the category. Owner asked: the category list, and whether the category is optional.
- 2026-11-25 (late evening, D-154): owner: "Accept them and Optional." Categories: "Not factually correct", "Outdated", "Missing source", "Other"; the category is optional on thumbs-down. The comment field already exists (API, UI, email). Build test-first: contract, backend validation and storage, UI, data-flow inventory.
