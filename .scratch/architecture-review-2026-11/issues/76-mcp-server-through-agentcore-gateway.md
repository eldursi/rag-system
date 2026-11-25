# 76 — An MCP server for "ask the docs" through AgentCore Gateway (future; MCP is not allowed now)

Status: needs-info
Blocked by: company policy (owner, 2026-11-25: MCP is not allowed at the company now)
Plan row: owner idea 2026-11-25 (D-150); "The case for AgentCore Gateway" in `docs/research/why-not-x-and-aws-samples-2026-11-25.md`
Spec: ../spec.md (Access)

## What to build, when MCP is allowed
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
- [ ] The company allows MCP, and the owner names the first client.
- [ ] A dev pilot: 1 Gateway, 1 API Gateway stage target, 20 golden-set questions through MCP match the REST answers.

## Comments
- 2026-11-25 (D-151): owner asked whether Backstage should call the Gateway too, long term. Answer: yes, once MCP is allowed, 1 Gateway can front both (Backstage through an HTTP passthrough target, agents through MCP), with 1 Entra ID token check. API Gateway must then accept only the Gateway (IAM), or there are 2 doors. Not before MCP is allowed.
