# 61 — Remove the managed-KB engine switch and its adapter after the cutover

Status: done
Blocked by: none
Plan row: ticket 25 follow-up (2026-11-18)
Spec: ../spec.md (Module shape, Shared env contract)

## What to build
Ticket 25 deleted `RagStack` and the managed-KB custom resource (D-109). Still in the code, deployed
by no stack: the `managed-kb` engine value in `src/compose.ts` and `QueryApiConstruct`, the adapter
`src/adapters/bedrock/bedrock-retrieval.ts`, `agentic-config.ts`, their IAM grants pinned by
`tests/fitness/query-api-iam.fitness.test.ts` on a standalone construct, the `max-agent-iteration`
fitness test and rule 5's `maxAgentIteration` sentence, and the dependency
`@aws-sdk/client-bedrock-agent` (no importer left). Removing them changes the env contract (D-104),
rule 5 and 2 fitness tests, so it needs an owner decision and a decision-log entry.

## Done when
- [ ] Owner decides: remove now, or keep as the documented rollback engine until the first production month.
- [ ] If removed: the engine switch, adapter, config, tests and the dependency go; the env contract
      and rule 5 are updated; `pnpm run check` is green; decision-log entry with alternatives.

## Comments
- 2026-11-18: `@aws-sdk/client-bedrock-agent` removal is a dependency change; the owner must agree.
- 2026-11-18 (consistency lint row 1.21): `Blocked by: 25` changed to `Blocked by: none`. Ticket 25 is done (D-109). Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
- 2026-11-19 (D-127): done. Owner decided on 2026-11-19: remove now ("I want to remove the old managed KB path"). Removed: the `managed-kb` engine switch (`RETRIEVAL_BACKEND` in the env contract, `compose.ts` and `QueryApiConstruct`), `bedrock-retrieval.ts` and its test, `agentic-config.ts`, the managed-KB IAM branch and its `query-api-iam` case, `max-agent-iteration.fitness.test.ts`, the console's `ENGINE_LABEL`, and `@aws-sdk/client-bedrock-agent` (lockfile updated with `pnpm install`). AGENTS.md rule 5 now says no answer path runs an agentic loop; rule 12 keeps the native `AWS::Bedrock::KnowledgeBase` statement. The synthesised templates differ only by the 2 removed env vars. Alternative "keep as the rollback engine until the first production month" rejected in D-127. Other dead code removed in the same change and the report: `.claude/reports/dead-code-removal-2026-11-19.md`. Not deployed.
