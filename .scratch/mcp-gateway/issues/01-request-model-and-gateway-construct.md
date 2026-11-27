# 01 — Request model on `POST /query` and `McpGatewayConstruct` behind `mcpGateway=true`

Status: ready-for-agent
Blocked by: none
Spec: ../spec.md

## Finding that shapes this ticket (2026-11-27, read-only)
`aws apigateway get-export --rest-api-id 0qzntenr1c --stage-name prod --export-type oas30` (dev) returns
`"/query": { "post": {} }` and no component schemas: no `operationId`, no `requestBody`, no responses. The
gateway builds the tool from this export (`../research-2026-11-27.md`), so without a body schema the tool has
no `text` input. Hence part A.

## Part A: describe the `POST /query` body (changes `RagRetrievalStack` in every environment)
In `QueryApiConstruct` (`infra/constructs/query-api-construct.ts`), on the `POST /query` method only:
- Add a request model for `application/json`: JSON schema object, required `text` (string, with a one-line
  description: the question in plain language) and required `idempotencyKey` (string, description: any new
  unique id for this call, for example a UUID). Match the fields the Lambda reads
  (`src/adapters/serving/lambda-handler.ts`, `fields.text`, `fields.idempotencyKey`).
- Why `idempotencyKey` is required (Codex review, verified 2026-11-27): the Lambda returns 400
  `missing idempotency key` without it (`lambda-handler.ts:190`), and an MCP client sends no
  `x-idempotency-key` header. The key is correlation only; the cost guard does not de-duplicate (D-163 notes:
  "a reused idempotency key charges the cap again (by design)"), so any agent-made value is safe. No Lambda
  change. A server-side fallback (API Gateway `requestId`) is the alternative for ticket 03.
- Add NO request validator. The Lambda keeps owning validation and its error contract
  (`contracts/query-response.contract.json`); a validator would change 400 responses for Backstage.
- `/feedback` stays as it is.

## Part B: the gateway construct (dev only, opt-in)
- New file `infra/constructs/mcp-gateway-construct.ts`, class `McpGatewayConstruct`, props: the `RestApi`.
  Use the L2 API in installed `aws-cdk-lib` 2.277.0 (`aws-cdk-lib/aws-bedrockagentcore`): `Gateway` with
  `GatewayAuthorizer.withNoAuth()` and MCP protocol; `gateway.addApiGatewayTarget(...)` with stage `prod`,
  tool filter `{ filterPath: '/query', methods: [POST] }`, and a tool override `{ path: '/query', method: POST,
  name: 'ask_the_docs', description: <what it returns: a grounded answer with source links, or a refusal when
  the docs do not cover the question> }`. The override gives the name, so no `operationName` is needed.
  No outbound credential provider (dev API mode is `none`).
- Deploy order (Codex review): the L2 target depends on the `RestApi`, not on its stage. AgentCore reads the
  stage export when it creates the target, so it could read the old `"post": {}`. Add
  `target.node.addDependency(api.deploymentStage)` so the stage with the new request model deploys first.
- Gateway name: short, valid for `^([0-9a-zA-Z][-]?){1,48}$`, for example `rag-ask-the-docs-test`.
- A `CfnOutput` with the gateway URL (MCP endpoint), so the pilot and the owner can read it.
- Create it in `infra/retrieval-stack.ts` only when `parseBoolean(this.node.tryGetContext('mcpGateway'), false)`
  is true. Throw a clear synth error when the flag is true in a production build (use the existing `isProd`
  that `buildRetrievalStack` receives). No `secret-header` guard (owner: not needed).
- No alarms, no preflight change, no change to `scripts/deploy-dev.sh` (it passes extra `--context` flags through).

## Part C: record
- `docs/deploy-dev-from-a-laptop.md`: a short section "Test MCP gateway (optional)": add it with
  `./scripts/deploy-dev.sh --deploy --context mcpGateway=true`, read the URL from the stack output, add the
  URL to Cursor (`.cursor/mcp.json`) or Kiro (`.kiro/settings/mcp.json`), remove it by deploying without the
  flag. Anyone with the URL can ask (no sign-in), the same as the API URL today (ADR-0019).
- `infra/AGENTS.md`: 1 line under "What lives here" for the construct and the flag.
- `docs/decision-log.md`: entry D-207 (check that it is still the next free number) with the owner decisions
  from `../spec.md`; it amends D-162. Update the "Closed options" row of the "Current decisions" table to point at it.

## Done when
- [ ] Tests written first and seen failing for the intended reason, then passing:
  - [ ] Default synth: `RagRetrievalStack` has 0 `AWS::BedrockAgentCore::*` resources.
  - [ ] `mcpGateway=true`: 1 `AWS::BedrockAgentCore::Gateway` with authorizer type `NONE`, 1
        `AWS::BedrockAgentCore::GatewayTarget` whose filter is `/query` `POST` only and whose override name is `ask_the_docs`.
  - [ ] `mcpGateway=true` in a production build throws.
  - [ ] The `POST /query` method has a request model with required `text` and `idempotencyKey`, and no request validator.
  - [ ] The `GatewayTarget` depends on the API stage (`DependsOn` in the template).
- [ ] Existing fitness tests still pass unchanged (rule 9: do not edit `*.fitness.test.ts`; if one blocks, stop and report).
- [ ] Green checkpoint, all 4, one at a time (AGENTS.md "Commands"); test counts recorded in `## Comments`.

## Comments
- 2026-11-27: builders must not commit (subagents cannot run git here); the main session commits.
