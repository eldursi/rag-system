# 02 — Dev pilot: deploy, 3 calls, owner connects Cursor and Kiro

Status: ready-for-agent (owner approved the dev deploy on 2026-11-27)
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
- [ ] `tools/list` shows `ask_the_docs` with a `text` input.
- [ ] The 3 calls behave as listed; any difference is explained.
- [ ] Audit records and cap count show the calls.
- [ ] The gateway URL and the Cursor and Kiro JSON snippets are in `## Comments` for the owner.
- [ ] `mkdocs build --strict` exits 0.

## Comments
