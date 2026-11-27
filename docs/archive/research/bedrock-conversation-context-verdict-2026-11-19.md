# Conversation context handling: verdict against the AWS guides

> **Superseded: D-180. The default follow-up path keeps the conversation in the `ConversationTable`; the Bedrock session is the rollback path (D-120).** This page is an archived record.

Owner question (2026-11-19): "Is our conversation context handling best practice and per the AWS guides?"

We read every source below on 2026-11-19 with the AWS docs MCP tools. We loaded the `amazon-bedrock`
skill first (topic `agent_skills`). No AWS API call was made. No code was changed.
This page builds on `bedrock-rag-sessions-2026-11-18.md`, D-120 and D-122.

## Verdict: Partly

The core mechanism is the documented AWS way. We send Bedrock's own `sessionId` on `RetrieveAndGenerate`.
We never make the id ourselves. We start a new session when Bedrock refuses an old one.
The AWS `amazon-bedrock` skill states these same 3 rules.
The gaps are around the mechanism, not in it:

1. We cannot see or test the follow-up question that Bedrock rewrites.
2. Our eval set has no follow-up cases, so the refusal rate on follow-ups is unknown.
3. We send no customer managed KMS key for sessions. AWS calls it optional, but the skill requires it for regulated data.
4. A page reload loses the thread. AWS gives no guidance for this case on `RetrieveAndGenerate`.

The session lifetime is now confirmed: 24 hours, from an AWS Knowledge Center article.

## What our code does

- `src/adapters/bedrock/s3-vectors-retrieval.ts` sends `sessionId` only when it matches Bedrock's format (2 to 100 characters of `[0-9a-zA-Z._:-]`).
- It sends no `sessionConfiguration`, so Bedrock encrypts the session with its own key.
- When Bedrock refuses the id with an error that names "session", the adapter asks once more without the id (D-122).
- `src/modules/serving/session-binding.ts` seals the id with an HMAC (a keyed hash) over the owner and the id. A caller gets only the sealed token (D-122). The audit record keeps a SHA-256 of the id.
- The widget keeps the turns and the token in memory only (D-120, alternative 6 rejected browser storage).
- Deploy 11 showed a follow-up answered from turn 1's context, and a stale id restarted (D-120).

## Check (a): is `sessionId` on RetrieveAndGenerate the documented way to do multi-turn?

| Our behaviour | AWS guidance | Source | Gap |
|---|---|---|---|
| We send back the `sessionId` that Bedrock returned. We never set our own. | "When you first make a `RetrieveAndGenerate` request, Amazon Bedrock automatically generates this value. You must reuse this value for all subsequent requests in the same conversational session. ... You can't explicitly set the `sessionId` yourself." | [A], [K] | None. |
| Same. | User guide, optional field `sessionId`: "Use the same value as a previous session to continue that session and maintain context from it for the model." | [B] | None. |
| Same. | Skill: "You MUST pass `sessionId` in `RetrieveAndGenerate` calls for multi-turn conversations". "You MUST NOT generate or set `sessionId` yourself". | [S] | None. |
| The Converse path (`Retrieve` then `Converse`) has no session. | `Retrieve` takes no `sessionId`. | [I] | Known, accepted in D-120. |

## Check (b): does the service rewrite the follow-up, and is the rewrite returned or loggable?

| Our behaviour | AWS guidance | Source | Gap |
|---|---|---|---|
| We rely on Bedrock to make the follow-up self-contained. | The orchestration prompt "turns the user's prompt into a search query". You can customize it. | [H] | AWS does not state in plain words that the orchestration prompt reads the session history. `[VERIFY]` |
| The grounding check sees the follow-up as typed (D-120). | The response has `citations`, `guardrailAction`, `output` and `sessionId`. It has no field for the rewritten query. | [A], [B] | **Yes.** We cannot audit or test the rewrite. |
| No model invocation logging is set up (no match in `infra/`). | Model invocation logging covers `Converse`, `ConverseStream`, `InvokeModel` and `InvokeModelWithResponseStream`, and "is only supported for calls made through the `bedrock-runtime` endpoint". `RetrieveAndGenerate` is on `bedrock-agent-runtime`. | [L] | The rewrite is probably not loggable. |
| Same. | Contradicting hint: the default knowledge base prompt "is visible in model invocation logs". | [H] | Whether the orchestration call and its output appear in those logs is `[VERIFY]` (1 dev test). |
| Not used. | `AgenticRetrieveStream` (Managed KB) returns "trace events for visibility into the process". | [M] | Only on a Managed KB. Ours is a customer-managed KB. |

## Check (c): session lifetime and expiry

| Our behaviour | AWS guidance | Source | Gap |
|---|---|---|---|
| D-120 marked 24 hours as `[VERIFY]`. Deploy 11 did not measure it. | "A knowledge base session lasts 24 hours. You can't extend the session, and you can't reactivate a session after it expires. However, within the 24-hour window, you can provide the same session ID in the next API call input to reuse the session." | [D] | **Closed.** This is an AWS Knowledge Center page; the MCP search returned its text verbatim. |
| Same. | The API reference and the user guide state no limit. The article does not say if 24 hours counts from the first call or the last. | [A], [B], [D] | The start point is `[VERIFY]`. "You can't extend the session" suggests from creation. |
| Retry once without the id on a refusal that names "session". | Skill: "Sessions expire after a timeout — start a new session if expired." The API names no session error. | [S], [A] | None. Our fail-soft retry is the guidance. |
| Not used. | The separate session management APIs (preview) have an idle timeout of 1 hour and a 30-day retention. These numbers do not apply to `RetrieveAndGenerate`. | [N] | None. Do not mix the 2 numbers up. |

## Check (d): `sessionConfiguration.kmsKeyArn`

| Our behaviour | AWS guidance | Source | Gap |
|---|---|---|---|
| We send no KMS key. Bedrock uses an AWS key. | `kmsKeyArn`: "The ARN of the AWS KMS key encrypting the session". The user guide: "To include a custom KMS key for encryption of the session." It is optional. | [C], [B] | None against the docs. |
| Same. | "You can encrypt sessions ... with a KMS key." The key policy must allow `bedrock.amazonaws.com` to call `kms:GenerateDataKey` and `kms:Decrypt`. | [E] | Permissive wording ("can"), not a recommendation. |
| Same. | Skill: "For HIPAA/GDPR workloads, You MUST encrypt session data with a customer-managed KMS key ... session data includes conversation history which may contain sensitive retrieved content". | [S] | **Partly.** D-120 calls questions personal data, so GDPR can apply. The owner must decide. |

## Check (e): AWS alternatives, and when each fits

| Option | What AWS says | Fits when | Source | Fit for us |
|---|---|---|---|---|
| `RetrieveAndGenerate` + `sessionId` (ours) | The documented multi-turn path for a customer-managed KB. Bedrock keeps the history. | You want answers with citations and no history store of your own. | [A], [B], [S] | **Current choice. Correct for our KB type.** |
| Own rewrite step (`Retrieve` then `Converse`) | The skill lists `Converse` with manual context for "Full prompt control". AWS gives no rewrite recipe for knowledge bases. | You must see, log and test the rewritten query, or the grounding check needs the full question. | [S] | The D-120 fallback. 1 extra model call per follow-up, plus a turn store. |
| Bedrock Agents (classic) memory | "Classic Bedrock Agents ... is in maintenance mode and closed to new customers." | Not for new work. | [O], [S] | **No.** |
| AgentCore Memory (short-term) | Stores each turn as an event by `actorId` and `sessionId`. It "lets the agent reload the entire conversation ... even if the service restarts or the customer returns later". Optional customer KMS key. | You run an agent loop and need history that survives restarts, per user. | [P], [Q] | Only if we move to AgentCore. Too large for this gap. |
| Bedrock session management APIs (preview) | Checkpoints for LangGraph or LlamaIndex apps. "Resume conversations and tasks from the point of interruption." Idle timeout 1 hour, 30-day retention, optional KMS key. | You use an open-source agent framework. | [N] | **No.** Preview, and we do not use those frameworks. |
| Managed KB + `AgenticRetrieveStream` | "Managed Knowledge Base does not support the `RetrieveAndGenerate` API." The caller sends the conversation as `messages`. It streams trace events. The skill says to default to a Managed KB for new RAG. | New RAG work, or a planned KB migration. | [M], [R], [S] | Later. It would also fix check (b), because we would hold the history and see the traces. |

## Check (f): keeping history across page reloads

| Our behaviour | AWS guidance | Source | Gap |
|---|---|---|---|
| The turns and the token live in browser memory. A reload loses them. The Bedrock session still lives for up to 24 hours. | No AWS page for `RetrieveAndGenerate` covers a client reload. AWS shows server-side stores for durable history: AgentCore Memory [P] and the session management APIs [N]. | [P], [N] | `[VERIFY]`: no official RAG guidance found. Our choice is a product choice, not an AWS rule. |
| D-120 rejected browser storage: questions are personal data. | The skill says to encrypt conversation history that may hold sensitive content. | [S] | Consistent with our rejection. |

## Ranked gaps, smallest fix, cost

1. **The rewrite is invisible, and the eval has no follow-ups.** We cannot test what Bedrock searched for.
   - Smallest fix: add 5 to 10 two-turn cases to `eval/golden_set.json`. Measure the refusal rate on turn 2.
   - Next step if it is poor: build the D-120 own-rewrite fallback.
   - Cost: the eval adds a few calls per run. The fallback adds 1 small-model call per follow-up.
2. **No customer managed KMS key for sessions.** AWS docs call it optional. The AWS skill requires it for GDPR data.
   - Smallest fix: 1 `kms.Key` in CDK with rotation on. The key policy allows `bedrock.amazonaws.com` `kms:GenerateDataKey` and `kms:Decrypt` [E]. Send `sessionConfiguration.kmsKeyArn`.
   - Cost: $1 a month per key, plus $1 a month for each of the first 2 rotations [T]. Request charges apply per call; the request count per session is `[VERIFY]`.
   - Owner decision first: does D-120's "personal data" make this a GDPR workload?
3. **A reload loses the thread.** AWS gives no rule here.
   - Smallest fix: none needed for correctness. If the owner wants it, keep the sealed token and the turns in `sessionStorage` (cleared when the tab closes).
   - That reverses D-120 alternative 6 and adds a row to the data-flow inventory.
   - Cost: no AWS cost.
4. **The 24-hour start point is unknown.** The 24-hour number is now confirmed [D].
   - Smallest fix: update D-120 and the 2026-11-18 research row 4 to cite [D] as confirmed. Keep `[VERIFY]` on the start point only.
   - Cost: none. The fail-soft retry already covers expiry.

## Sources

- [A] RetrieveAndGenerate API reference: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerate.html
- [B] Query a knowledge base and generate responses: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-retrieve-generate.html
- [C] RetrieveAndGenerateSessionConfiguration: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerateSessionConfiguration.html
- [D] AWS Knowledge Center, reuse a knowledge base session: https://repost.aws/knowledge-center/bedrock-reuse-knowledge-base-session (text from the AWS docs MCP search result)
- [E] Encryption of knowledge base resources, section "Encryption of knowledge base retrieval": https://docs.aws.amazon.com/bedrock/latest/userguide/encryption-kb.html
- [H] Configure and customize queries and response generation: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html
- [I] Retrieve API reference: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_Retrieve.html
- [K] SDK reference, `sessionId` on the RetrieveAndGenerate request: https://docs.aws.amazon.com/sdk-for-kotlin/api/latest/bedrockagentruntime/aws.sdk.kotlin.services.bedrockagentruntime.model/-retrieve-and-generate-request/session-id.html
- [L] Monitor model invocation using CloudWatch Logs and Amazon S3: https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html
- [M] AgenticRetrieveStream API reference: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_AgenticRetrieveStream.html
- [N] Session management APIs (preview): https://docs.aws.amazon.com/bedrock/latest/userguide/sessions.html
- [O] Bedrock Agents classic maintenance mode: https://docs.aws.amazon.com/bedrock/latest/userguide/agents-classic-maintenance-mode.html
- [P] AgentCore Memory types: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/memory-types.html
- [Q] AgentCore harness memory: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/harness-memory.html
- [R] AWS ML blog, multi-tenant chat on a Managed Knowledge Base: https://aws.amazon.com/blogs/machine-learning/build-multi-tenant-agentic-chat-applications-on-enterprise-data-with-amazon-bedrock-managed-knowledge-base/
- [S] AWS `amazon-bedrock` agent skill, `references/knowledge-bases-retrieval.md`, section "Session Management", and `SKILL.md` (loaded with `aws___retrieve_skill`)
- [T] AWS KMS pricing: https://aws.amazon.com/kms/pricing/
