# Ask the docs from an AI coding tool (test gateway)

Until the platform team sets up the company MCP gateway, you can reach the docs assistant from an AI
coding tool (Claude Code, Cursor, Kiro) through this test gateway, like this: see [Connect](#connect).

MCP is a standard way for AI tools to call outside tools. The test gateway is a dev-only MCP
endpoint in front of `POST /query` ([D-207](decision-log.md#d-207)). It offers 1 tool, `ask_the_docs`, with 1 input,
`text`. The gateway is an Amazon Bedrock AgentCore Gateway. It speaks MCP version 2025-03-26 only.

## Connect

[![A coding tool calls the dev gateway and the query API](assets/slides/mcp-route.png)](assets/slides/mcp-route.png)

[View the steps](assets/slides/mcp-route.gif)

The dev gateway URL is:

```text
https://rag-ask-the-docs-test-suzrfvdfj9.gateway.bedrock-agentcore.eu-west-1.amazonaws.com/mcp
```

**Claude Code.** Proven on 2026-11-27: the status is Connected, and 1 call returned "90 days hot, then 1 year
cold, then deleted" with 1 citation.

1. Run `claude mcp add --transport http rag-docs <URL>`. Add `--scope user` to use it in all projects.
2. Start a new session and run `/mcp`. The server `rag-docs` must show Connected.
3. Ask a question about the docs. Claude Code calls `ask_the_docs`.
4. To remove it, run `claude mcp remove rag-docs -s local`.

**Cursor.** Put this in `.cursor/mcp.json`. The owner has not tested Cursor yet `[VERIFY]`.

```json
{ "mcpServers": { "rag-docs": { "url": "<URL>" } } }
```

**Kiro.** Put the same JSON in `.kiro/settings/mcp.json`. The owner has not tested Kiro yet `[VERIFY]`.

## Limits

- Dev only. A production build refuses the gateway.
- There is no sign-in. Anyone with the URL can ask. This is the same accepted risk as API mode `none`
  ([ADR-0019](adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md)).
- Each answered question counts toward the daily cap ([dev value](system/system-map.md#where-it-runs)) and costs Bedrock money.
- An API 4xx error comes back as a generic `isError` result: "An internal error occurred".
- The dev index is stale. The dev GitLab source is fake ([D-205](decision-log.md#d-205), [D-206](decision-log.md#d-206)).
  Answers show `stale: true`.
- The gateway also lists its own search tool, `x_amz_bedrock_agentcore_search`. Ignore it.
- The test gateway is temporary. When the company gateway exists, we hand over and remove it
  (ticket `03-hand-over-to-company-gateway`).

## Deploy and remove (developer)

See [Dev account from a laptop](deploy-dev-from-a-laptop.md#test-mcp-gateway-optional).
