# Bedrock `RetrieveAndGenerate` sessions, for follow-up questions

> **Superseded: D-180. The default follow-up path keeps the conversation in the `ConversationTable`; the Bedrock session is the rollback path (D-120).** This page is an archived record.

We read every source below on 2026-11-18, for ticket 70. On 2026-11-19 we checked each claim again
against the AWS pages (ticket 70 build, D-120) and corrected 3 rows; the "Checked 2026-11-19" column
says what changed. No AWS call was made.
A session is the memory Bedrock keeps between 2 `RetrieveAndGenerate` calls that send the same `sessionId`.
A follow-up is a question that only makes sense after the one before it ("and for production?").

## Answers

| # | Question | Answer | Source | Checked 2026-11-19 |
|---|----------|--------|--------|--------------------|
| 1 | Who makes the `sessionId`? | Bedrock. The first call returns one. "You can't explicitly set the `sessionId` yourself." It is 2 to 100 characters of `[0-9a-zA-Z._:-]`. | [A] | Confirmed, quoted from the request and the response element. |
| 2 | How is context kept? | Bedrock keeps it on its side. You "must reuse this value for all subsequent requests in the same conversational session", and it "allows Amazon Bedrock to maintain context and knowledge from previous interactions". The caller sends only the new question. | [A], [B] | Confirmed. The quote now says "must reuse", as the page does. |
| 3 | What does Bedrock do with that context? | Before retrieval, an orchestration prompt "turns the user's prompt into a search query" [H]. A blog test saw "items 15 onward" become "AWS account setup, steps from 15 onward" when a `sessionId` was sent [E]. The rewritten query is not in the response. | [H], [E] | **Corrected.** The old row said AWS does not document this step. [H] documents the orchestration prompt; only its use of the session history is shown by the blog alone. |
| 4 | How long does a session live? | 24 hours, per an AWS re:Post Knowledge Center article: "A knowledge base session lasts 24 hours. You can't extend the session, and you can't reactivate a session after it expires." The API reference states no limit. Whether 24 hours counts from the first call or the last is not stated. `[VERIFY]` | [D] | **Corrected.** The article still refuses our fetch (HTTP 403); the quote comes from the search result text for that page. It adds that a session cannot be extended. |
| 5 | What happens after expiry? | Not documented. The error list has `ValidationException` (400) and `ResourceNotFoundException` (404), among others, and names no session error. Our adapter treats either one, on a call that sent a `sessionId`, as "start a new session" (D-120). `[VERIFY]` at a dev deploy. | [A] | Confirmed: no session error in the list. |
| 6 | `sessionConfiguration` and KMS | Optional. Its only field is `kmsKeyArn`: "The ARN of the AWS KMS key encrypting the session". The user guide: "To include a custom KMS key for encryption of the session." Without it, Bedrock uses its own key. | [C], [B] | Confirmed. We send none (D-120). |
| 7 | What is billed? | No price line for sessions or session storage. You pay the model tokens of each call. The rewrite step is a model call too, so a follow-up costs more tokens than a first question. The size of that extra is not published. `[VERIFY]` in the cost report. | [F], [H] | Not re-read: the pricing page renders in the browser and our fetch got no text. Kept as `[VERIFY]`. |
| 8 | Limits | `sessionId` length 2 to 100. "This API cannot be used with managed knowledge bases." Ours is a classic (self-managed) knowledge base, so it is not affected. `Retrieve` takes no `sessionId`, so the Converse path (Retrieve, then Converse) has no session. | [A], [I] | **Added** the `Retrieve` fact (request syntax read on 2026-11-19). |
| 9 | Does it work on S3 Vectors? | Yes, as far as the docs say. The S3 Vectors section lists limits on metadata, binary vectors and filters, and none on sessions or `RetrieveAndGenerate`. Our live proof already calls `RetrieveAndGenerate` on this store. A follow-up with a `sessionId` was not tried live. `[VERIFY]` | [G], [B] | Not changed. |
| 10 | Do guardrails apply each turn? | Yes. `guardrailConfiguration` sits in the request, so every call sends it. "Guardrails are applied only to the input and the generated response from the LLM. They are not applied to the references retrieved from Knowledge Bases at runtime." Our grounding check (`AnswerPolicy.finalise`) runs after each call, in our code. | [B], [H] | Confirmed; quote taken from [B]. |
| 11 | IAM | A call with a `sessionId` is still the `bedrock:RetrieveAndGenerate` action. The separate `CreateSession`, `GetSession` and `ListSessions` actions belong to Bedrock's session-management API, which `RetrieveAndGenerate` does not use. | [J] | **Added.** No IAM change is needed. |

## The alternative: our own rewrite step

1. Before retrieval we send the last 2-3 turns plus the follow-up to a small model, and it returns 1 standalone question.
2. The audit record keeps that rewritten question, so we can see and test the rewrite. We pay 1 extra model call per follow-up, and we store the turns ourselves.
3. The grounding check would then see the standalone question, not the short follow-up (see row 3: Bedrock does not return its rewrite).
4. We build it only if Bedrock's rewrite proves poor in the eval, if follow-ups refuse too often, or if sessions on S3 Vectors fail live.

## Sources

- [A] RetrieveAndGenerate API reference: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerate.html
- [B] Query a knowledge base and generate responses: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-retrieve-generate.html
- [C] RetrieveAndGenerateSessionConfiguration: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerateSessionConfiguration.html
- [D] re:Post Knowledge Center, "reuse a knowledge base session": https://repost.aws/knowledge-center/bedrock-reuse-knowledge-base-session (the page refuses our fetch with HTTP 403; the quote comes from the search result text for this page)
- [E] Classmethod blog, the `sessionId` also rewrites the query (2024-05-06): https://dev.classmethod.jp/articles/retrieve-and-generate-sessionid-parameter-session-query-rewrite
- [F] Amazon Bedrock pricing: https://aws.amazon.com/bedrock/pricing/
- [G] Vector store prerequisites, the S3 Vectors section: https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-setup.html
- [H] Configure queries (orchestration and generation prompt templates, Guardrails): https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html
- [I] Retrieve API reference: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_Retrieve.html
- [J] Service Authorization Reference, Amazon Bedrock actions: https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonbedrock.html
