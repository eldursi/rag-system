# 76 — An MCP server for "ask the docs" (our own MCP; later, not MVP)

Status: needs-info
Blocked by: none. Owner input: the first MCP client, and MVP or later. Company concern is MCP servers written by others; our own is allowed (owner, D-152; confirm with the policy owner `[VERIFY]`)
Plan row: owner idea 2026-11-25 (D-150); "The case for AgentCore Gateway" in `docs/research/why-not-x-and-aws-samples-2026-11-25.md`
Spec: ../spec.md (Access)

## What to build
MCP (Model Context Protocol) lets an agent, for example a coding agent, discover and call a tool. AgentCore
Gateway can expose `POST /query` as 1 MCP tool through an API Gateway stage target, so every call still runs
the grounding check, PII masking, daily cap and audit record
(https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-api-gateway.html, read 2026-11-25).
The Gateway's own Knowledge Base tool needs a Managed KB, which is closed (D-149), so it does not fit.

## Research to refresh before any build (facts change fast)
- Inbound auth with the company's Microsoft Entra ID: Gateway takes a JWT authorizer with a discovery URL
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-inbound-auth.html); confirm Entra ID
  v2 tokens work and which claim names the user `[VERIFY]`.
- Which MCP clients the company would allow, and how they sign in to Entra ID (Entra does not offer dynamic
  client registration `[VERIFY]`).
- Passing our `x-rag-proxy-secret` header and the user into `x-rag-user` (interceptor Lambda?) `[VERIFY]`.
- Per-user rate limits on `$.context.jwt.sub` (approximate, fail open; release notes, 2026-08).

## Done when
- [ ] The owner names the first client and chooses option 1 (AgentCore Gateway) or option 2 (our own server with the MCP TypeScript SDK), D-152.
- [ ] The company's policy owner confirms that the chosen option counts as our own MCP.
- [ ] A dev pilot: 1 Gateway, 1 API Gateway stage target, 20 golden-set questions through MCP match the REST answers.

## Comments
- 2026-11-25 (D-152): owner: "If it's a custom MCP that I write, it should be fine." Unblocked. Option 2 is our own MCP server with `modelcontextprotocol/typescript-sdk` (v2.4.0, 2026-10-23).
- 2026-11-25 (D-151): owner asked whether Backstage should call the Gateway too, long term. Answer: yes, once MCP is allowed, 1 Gateway can front both (Backstage through an HTTP passthrough target, agents through MCP), with 1 Entra ID token check. API Gateway must then accept only the Gateway (IAM), or there are 2 doors. Not before MCP is allowed.
- 2026-11-25 (late evening, D-154): owner: not MVP ("the MCP isn't MVP right now"); first clients Cursor and Kiro; AgentCore Gateway or our own code with the MCP TypeScript SDK: undecided. The identity provider for MCP clients is part of the shelved Entra work (ticket 77), a to-do. Plan and diagrams: the handoff of 2026-11-25 18:14, sections 3.3, 7 and 8 (Phase B).
