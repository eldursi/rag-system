# 02 — Dev pilot: deploy, 3 calls, owner connects Cursor and Kiro

Status: ready-for-human (agent part done 2026-11-27; the owner connects Cursor and Kiro with the URL below, then deletes this ticket)
Blocked by: 01
Spec: ../spec.md

## What to do
1. `./scripts/deploy-dev.sh --deploy --context mcpGateway=true` with `EXPECTED_ACCOUNT_ID` set and the same
   `OPS_ALERT_EMAIL` as the live subscription on the `RagIngestionStack-OpsAlerts` topic (read it; do not change it).
2. Read the gateway URL from the `RagRetrievalStack` outputs.
3. MCP `initialize` and `tools/list` (JSON-RPC over HTTPS with `curl`): expect 1 tool, the target-prefixed
   `ask_the_docs` (format `<targetName>___ask_the_docs`), with 1 required input, `text` (the idempotency key is optional).
   Send `Content-Type: application/json` and `Accept: application/json, text/event-stream` on every call; after
   `initialize`, also send `MCP-Protocol-Version` (the version `initialize` returned) and the returned
   `Mcp-Session-Id`, if any (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-sessions.html).
   Before the 3 calls, run `aws apigateway get-export ... --export-type oas30` and confirm `/query` `post` now
   has a `requestBody` schema.
4. 3 `tools/call` calls, no more (owner: keep cost low):
   - a question the corpus answers: expect an answer with source links;
   - a question the corpus does not cover: expect a refusal;
   - an empty `text`: expect the 400 `request/malformed` error passed back.
5. Check the 3 calls in the audit log and the daily cap counter.
6. Record the outputs (trimmed) under `## Comments` and 1 decision-log line under the ticket 01 entry.

## Done when
- [x] `tools/list` shows `ask_the_docs` with a `text` input.
- [x] The 3 calls behave as listed; any difference is explained.
- [x] Audit records and cap count show the calls.
- [x] The gateway URL and the Cursor and Kiro JSON snippets are in `## Comments` for the owner.
- [x] `mkdocs build --strict` exits 0.

## Comments
- 2026-11-27, run by the main session (owner away; owner approved the dev deploy and the 3-call pilot).
  - **Deploy.** 2 failed attempts first, both rolled back cleanly (`UPDATE_ROLLBACK_COMPLETE`, API kept serving):
    AgentCore refused the export because `POST /query`, then `POST /feedback`, had no `responses`. Fixed in
    `c7c9cc7` and `7c91232` (a 200 method response on each, documentation only). Deployed with
    `--context mcpGateway=true --context anomalyMonitorArn=<Default-Services-Monitor> --context gitlabProjects=meridian/handbook`.
    The last 2 values keep dev as it was: without them the preview destroyed the sync machines and added a second
    anomaly monitor (D-206).
  - **Gateway URL:** `https://rag-ask-the-docs-test-suzrfvdfj9.gateway.bedrock-agentcore.eu-west-1.amazonaws.com/mcp`
  - **Export now:** the gateway built the tool input from the request model (see `tools/list`).
  - **initialize:** server agreed `protocolVersion` `2025-03-26` (it rejects `2025-06-18` on later calls with
    "Unsupported protocol version"). No `Mcp-Session-Id` header was returned.
  - **tools/list:** 2 tools: `x_amz_bedrock_agentcore_search` (the gateway's own tool-search tool) and
    `RagRetrievalStackMcpGatewayQueryTargetB2280AAD___ask_the_docs`, input `{ text (required), idempotencyKey, basePath }`.
  - **Call 1** (f1, "how long are application logs retained?"): answered, "90 days hot, then 1 year cold, then deleted",
    1 citation (Data Classification Policy), latency 2.8 s.
  - **Call 2** (r2, "what was Meridian's Q3 revenue in dollars?"): `refused: true`, "I couldn't find a grounded answer in the docs."
  - **Call 3** (empty `text`): the Lambda rejected it (400 `missing text`, 14 ms). Difference: the gateway returned
    `isError: true` with "An internal error occurred. Please retry later." instead of the API's message.
  - **Audit** (`/rag/audit-retrieval`): 3 records, answered 200, refused 200, rejected 400 `missing text`. The 2
    questions carry the API Gateway request id as `idempotencyKey` (D-207 fallback works). Cap counter
    `count#2026-11-27` = 8 of 40 after the pilot; the rejected call is not charged (same as REST).
  - **Follow-ups (not done, owner decides):** (1) a short `gatewayTargetName` (for example `docs`) so the tool name
    is `docs___ask_the_docs`, not 62 characters (Gemini CLI cuts names at 63); it replaces the target. (2) Newer MCP
    versions via the gateway protocol config if Cursor or Kiro refuse `2025-03-26`. (3) Turn off the gateway's
    search tool if it confuses agents.
  - **For the owner, Cursor** (`.cursor/mcp.json`):
    `{ "mcpServers": { "rag-docs": { "url": "https://rag-ask-the-docs-test-suzrfvdfj9.gateway.bedrock-agentcore.eu-west-1.amazonaws.com/mcp" } } }`
  - **For the owner, Kiro** (`.kiro/settings/mcp.json`): the same JSON shape, `mcpServers` → `rag-docs` → `url`.
  - **Gotcha (D-208 deploy, 2026-11-27):** the gateway caches the tool list. A change to the `POST /query` request
    model does not reach `tools/list` until the target re-reads the export:
    `aws bedrock-agentcore-control synchronize-gateway-targets --gateway-identifier <gatewayId> --target-id-list <targetId>`
    (done once after D-208; the tool input is now only `text`, plus the gateway's own `basePath`).
  - **Remove the gateway:** `./scripts/deploy-dev.sh --deploy` with the same 2 dev values and without `mcpGateway=true`.
- **Claude Code connects (2026-11-27, 22:10 UTC).** Added with
  `claude mcp add --transport http rag-docs <gateway URL>` (local scope, `~/.claude.json`); `claude mcp get rag-docs`
  shows `✔ Connected`, so Claude Code accepts MCP `2025-03-26`. 1 call from a headless session (`claude -p`):
  tool `mcp__rag-docs__RagRetrievalStackMcpGatewayQueryTargetB2280AAD___ask_the_docs`, question "how long are
  application logs retained?", answer "90 days hot, then 1 year cold, then deleted", 1 citation (Data
  Classification Policy). Claude Code loads the tool schema on demand (`ToolSearch`) before the first call.
  Remove: `claude mcp remove rag-docs -s local`.
- **Why the answer said `stale: true` (checked 2026-11-27, 22:16 UTC).** Expected in dev, not a gateway fault.
  The freshness table holds 1 item, `source#gitlab`, `indexedAt` `2026-11-18T12:33:48Z` (job `B4TUDYOGDN`), so the
  index age is 9 days. Dev's source `meridian/handbook` is not a real GitLab project: every ExportAll run fails with
  `401` (D-205), so no run can write a newer watermark. The machines and the schedule were recreated by the
  16:05 UTC deploy (created 16:06-16:07 UTC) and have 0 executions; the first run is 2026-11-28 03:00 UTC and will
  fail the same way. Alarm `IngestAllSourceFreshnessAlarmgitlab` is in `ALARM` since 16:07 UTC; the schedule DLQ is
  empty. D-206 "Next" removes the fake source at the next dev deploy; the index age then reads unknown.
