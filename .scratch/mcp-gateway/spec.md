# Spec: a test MCP gateway for "ask the docs" (AgentCore Gateway in front of `POST /query`)

Status: plan of 2026-11-27, trimmed after a lean review the same day. Status lives in each ticket under
`issues/`, numbered in build order. Take the lowest-numbered ticket with `Status: ready-for-agent` whose
`Blocked by` tickets are done. Research (primary sources, read 2026-11-27): `research-2026-11-27.md`.
Parent ticket: `../architecture-review-2026-11/issues/76-mcp-server-through-agentcore-gateway.md`.

## Problem

Colleagues use AI agents: Cursor, Kiro, Copilot, Gemini and Slack agents. They want these agents to ask
the knowledge base. The agents speak MCP (Model Context Protocol: a standard way for an agent to find and
call a tool). Our API speaks REST (`POST /query`). Something must translate MCP to REST.

The company will later run an AgentCore Gateway in the company account that this project deploys to. Until
then, we add our own test gateway in dev, prove it works, and remove it.

## Owner decisions (2026-11-27)

1. **Amazon Bedrock AgentCore Gateway**, not AgentCore Runtime. AWS runs the MCP server; we write
   configuration only, no MCP server code.
2. **API Gateway REST API stage target.** The gateway points at our existing `/query` API in the same account
   and Region (that target type requires it).
3. **No sign-in for now** (inbound authorizer `NONE`). The platform team adds sign-in later. Dev only.
4. **First clients: Cursor and Kiro.** Same protocol; the owner connects them by hand with the gateway URL.
5. **Opt-in and 1-command removal.** Context flag `mcpGateway=true` adds the gateway. A dev deploy without the
   flag removes it.
6. **Cheap pilot: 3 calls**, not a 20-question comparison. The gateway forwards to the same Lambda, so answer
   quality is the same by construction.
7. **Temporary.** The company gateway replaces ours (ticket 03). The ADR waits until then.

## The design

```
  Cursor ─┐                ┌──────────── dev account, eu-west-1 ─────────────────────────┐
          ├── MCP ────────►│ RagRetrievalStack                                            │
  Kiro  ──┘  (no sign-in)  │   McpGatewayConstruct (only with mcpGateway=true)            │
                           │     AgentCore Gateway, authorizer NONE                       │
                           │     target: API Gateway stage "prod", POST /query only       │
                           │     tool: ask_the_docs (input: text)                         │
                           │                │ REST                                        │
                           │                ▼                                             │
                           │   API Gateway /query ──► Query Lambda: grounding check,      │
                           │   PII masking, daily cap, audit record ──► Knowledge Base    │
                           └──────────────────────────────────────────────────────────────┘
```

Every MCP answer runs the same code path as a Backstage answer (AGENTS.md rule 5).

The gateway lives inside `RagRetrievalStack`, not in its own stack: no cross-stack reference, no script change,
and removal is a normal deploy without the flag.

## Out of scope

- Sign-in (Entra ID, Cognito or IAM), per-user rate limits, the `secret-header` API mode: later.
- Clients other than Cursor and Kiro: after sign-in exists.
- A production gateway; production uses the company gateway (ticket 03).
- Any change to the answer path, the grounding check or the cost cap.
- AgentCore Runtime, MCP server code, a raw search tool (it would skip the grounding check, rule 5).
- Preflight checks, alarms, an ADR and an architecture-doc section for the test gateway.

## Acceptance criteria for the whole feature

1. Without `mcpGateway=true`, synth has no AgentCore resources.
2. With `mcpGateway=true`, synth has 1 gateway (authorizer `NONE`) and 1 target exposing only `POST /query`.
3. Synth refuses `mcpGateway=true` in a production build.
4. The MCP `tools/list` call returns 1 tool for `ask_the_docs` with 1 required input, `text`.
   (Owner, 2026-11-27: the idempotency key becomes optional; the Lambda falls back to the API Gateway request id.)
5. 3 live calls in dev behave like REST: 1 answered with source links, 1 refused, 1 empty `text` rejected (400).
   The audit log and the daily cap count show the calls.
6. A dev deploy without the flag removes the gateway.
7. The green checkpoint (AGENTS.md, 4 commands) passes after the build ticket.

## Tickets

| # | Ticket | Kind |
|---|---|---|
| 01 | Request model on `POST /query` and `McpGatewayConstruct` behind `mcpGateway=true` | build |
| 02 | Dev pilot: deploy, 3 calls, owner connects Cursor and Kiro | live test |
| 03 | Hand over to the company gateway, ADR, remove ours | later |
