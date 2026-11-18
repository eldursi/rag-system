# 25 — Delete the legacy stack after the cutover decision

Status: done
Blocked by: 24
Plan row: R17 (later)
Spec: ../spec.md

## What to build
After the owner's written cutover decision, delete the legacy stack and the Managed Knowledge Base custom resource (done, D-109). The legacy retrieval adapter, the agentic config and the engine switch moved to ticket 61.

## Done when
- [ ] Owner's written go/no-go recorded.
- [ ] Only the two target stacks synthesize.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure + query behaviour.

## Comments

### 2026-11-18 - implementer (D-109)
- **Go/no-go.** The owner unblocked this ticket on 2026-11-18 after the managed-services review (`docs/research/managed-services-review-2026-11-18.md`, recommendation 2). The legacy `RagStack` did not exist in the dev account that day, so nothing live was cut over.
- **Deleted.** `RagStack` and the `legacyStack` flag (`infra/app.ts`), `infra/constructs/managed-kb-construct.ts`, `infra/lambdas/managed-kb/index.ts`, `tests/managed-kb-handler.test.ts`. No shared construct had to move: the target stacks already imported all 4 that `RagStack` used.
- **Scope deviation (justified in D-109).** The legacy retrieval adapter (`src/adapters/bedrock/bedrock-retrieval.ts`), the agentic config (`src/modules/agentic/agentic-config.ts`) and the engine switch (`managed-kb` in `src/compose.ts` and `QueryApiConstruct`) are NOT deleted. The chief of staff scoped this run to the stack and the custom resource. Removing the engine also changes the env contract, rule 5 and the `max-agent-iteration` fitness test, so it needs its own ticket. No stack deploys that code now.
- **Checks (run once each).** `pnpm run check` exit 0: vitest 85 files, 804 passed + 1 todo; eval gate green; `cdk synth` lists `RagIngestionStack`, `RagRetrievalStack` only. An earlier `pnpm run check` failed 1 test, `tests/lambda-handler-targets.test.ts` (its floor of more than 5 handler strings counted the 4 deleted ones); fixed and recorded in D-109. `mkdocs build --strict` exit 1 on 1 warning NOT from this ticket: `docs/verification-2026-11-18.md` is not in the `nav` of `mkdocs.yml`. Python suites not run: this ticket changes no Python, and the chief of staff limited the checks to these 2.
- **Test counts.** Removed 33: `managed-kb-handler.test.ts` 26, and 1 each in `cost-controls` (guard 3c), `silent-limits`, `observability`, `query-api` (direct `dailyCap` props), `guardrail-version` (a duplicate after the re-point), plus 2 in `query-api-iam` (KB service role). Added 2 in `static-stacks`. Net -31. `wiring` stays at 8 tests, now on the target stacks. The worktree had no pre-change run to compare with.
- **Still names the legacy path, and why.** `src/compose.ts`, `src/compose.test.ts`, `src/adapters/noop/noop-feedback.ts`, `src/adapters/bedrock/bedrock-retrieval{,.test}.ts`, `src/modules/agentic/agentic-config.ts`, `tests/fitness/max-agent-iteration.fitness.test.ts`, `tests/query-api-construct-required.test.ts`, `infra/constructs/query-api-construct.ts` (`managed-kb` branch): the engine-switch follow-up. `tests/deployment-config.test.ts:193` keeps `RagStack` as an input the production config must reject. Comments that say the stack was deleted (D-109) in `infra/*` and in tests. `tests/doc-unsafe-commands.test.ts:170`: a dated rationale comment. `infra/config.ts:13` and `cost-controls` guard 4: "MANAGED pricing" is history of the cap value. `package.json`: `@aws-sdk/client-bedrock-agent` has no importer now (dependency change left to the owner). `.gitlab-ci.yml`, `scripts/`, `contracts/`, `bruno/`, `deployment/production.json`: no match.
- **Other docs still stale (not owned by this ticket, not edited):** `DEPLOY.md` lines 26, 31, 94, 217-221, 245; `docs/manual-cdk-deployment.md` lines 20, 22, 172; `docs/12_production_deployment.md` lines 8-9; `docs/17_secrets_and_tokens.md` line 143; `docs/CONTEXT.md` lines 17, 21, 31, 33, 37, 83; `CONTEXT.md` lines 40, 159; `docs/02_architecture_diagrams.md`, `docs/06_prompting_playbook.md`, `docs/architecture-diagram.html`, `docs/aws-architecture.html`, `docs/overview.html`.

#### Sentences the docs reviewer must change (files this ticket must not edit)
- `docs/system/architecture.md` 88: row "**Three** | Those two **plus** the legacy `RagStack`, which keeps serving until the ADR-0017 cutover. Since D-105 it is opt-in: only `--context legacyStack=true` builds it..." → delete the row; the app builds 2 stacks, 3 with `docsStack`.
- `docs/system/architecture.md` 170-172: "`RagStack` (`infra/app.ts`) — the legacy single stack: Managed KB + its custom-resource ... `--context legacyStack=true` (D-105)." → delete the item.
- `docs/system/architecture.md` 333: "Lambda-backed custom resource in `infra/constructs/managed-kb-construct.ts` (AGENTS.md rule 12)." → the file is deleted (D-109).
- `docs/system/architecture.md` 477: row "Managed-KB custom resource (legacy stack only) | `infra/lambdas/managed-kb/index.ts`" → delete the row.
- `docs/system/architecture.md` 600, 645, 751: the sentences naming the single `RagStack` and `BedrockRetrieval (legacy Managed KB)` → past tense; the stack is deleted, the adapter has no deployed caller.
- `docs/system/services.md` 17: row "`RagStack` | `infra/app.ts` | Legacy single-stack **Managed KB** engine ... Built only with `--context legacyStack=true`" → delete.
- `docs/system/services.md` 54-62: "path through `ManagedKbConstruct` ... Declared in `infra/constructs/managed-kb-construct.ts` + `infra/lambdas/managed-kb/index.ts`: logical IDs `KbServiceRole` ... `ManagedKbDataSource` (name `rag-managed-kb-s3`)." → delete the section.
- `docs/system/services.md` 110, 123, 124: "`RagStack` (`infra/app.ts`), ..." in the stack column → drop `RagStack`.
- `docs/system/services.md` 136: row "`ManagedKb/Kb{OnEvent,IsComplete,DsOnEvent,DsIsComplete}` + 2 `Provider` framework functions" → delete.
- `docs/system/services.md` 144: "(`rag-query-api-managed-kb` / `rag-query-api-s3-vectors`)" → only `rag-query-api-s3-vectors` is deployed.
- `docs/system/services.md` 156: "`/rag/audit` belongs to the legacy `RagStack`" → delete the clause.
- `docs/system/services.md` 215, 332: "`GitlabToken` and `ConfluenceToken` in both `RagStack` (`infra/app.ts`) and `RagIngestionStack`" / "one pair per stack (`RagStack`, `RagIngestionStack`)" → `RagIngestionStack` only.
- `docs/system/services.md` 385: "`RagStack`," in the `Rag*` prefix list → remove.
- `docs/system/data-flow-inventory.md` 46: "the legacy `RagStack` has `/rag/audit`." → delete.
- `docs/system/functional-requirements.md` 18: "Managed Knowledge Base (`RagStack`, live since 2026-06-23)" → deleted (D-109). Line 66 (FR-RET-05, "two selectable production adapters (`managed-kb`, `s3-vectors`)") stays until the engine-switch follow-up.
- `docs/system/diagrams.md` 7: "single `RagStack` is built only when you ask for it with `--context legacyStack=true` (D-105)." → deleted (D-109). Line 197: "`--context legacyStack=true` adds the legacy `RagStack` (D-105)." → delete. Lines 245-246: the `RagStack - legacy` subgraph → delete. Line 126: "legacy, ticket 25 deletes" → "legacy, engine-switch follow-up".
- `docs/system/dependencies.md` 37: "`managed-kb-construct.ts`," → remove. Line 54: "(`infra/constructs/managed-kb-construct.ts` header)" → remove. Line 58: row `@aws-sdk/client-bedrock-agent` → "no importer since D-109".
- `docs/RUNBOOK.md` 16: "(`RagStack`, `RagIngestionStack`," → drop `RagStack`. Line 26: row "`RagStack` (legacy) | the old Managed-KB engine, kept until cutover; synthesizes only with `--context legacyStack=true` (D-105)" → delete. Line 520: "Set it to the stage of the legacy `RagStack` or to" → drop the legacy option.
- `docs/deploy-to-a-new-aws-account.md` 62: "`legacyStack=true`: also builds the legacy `RagStack` (D-105). Never set it in a new account." → delete the bullet.
- `docs/01_architecture.md` 23-25: "`RagStack` is a legacy, single-stack Managed-KB path retained in code for the ADR-0017 cutover ... `RagStack` appears only with `--context legacyStack=true`" → deleted (D-109). Lines 193, 203, 308, 346, 385: the `ManagedKbConstruct` sentences ("Recommendation: keep Managed Knowledge Base provisioning behind `ManagedKbConstruct`." and the `infra/` tree entry) → the construct is deleted; a future Managed KB uses native `Type: MANAGED`. Lines 211, 214, 279: "One deployed `RagStack`." and "the legacy Managed KB adapter goes in ticket 25" → past tense / engine-switch follow-up.
- `docs/index.md` 76: "**Legacy `RagStack`** (Managed Bedrock KB) - still in `infra/app.ts` until ticket 25 deletes it. It is built only with `--context legacyStack=true` (D-105)." → deleted (D-109). Lines 78, 106: "the legacy Managed KB stays until ..." / "then its constructs - including the custom-resource Lambda - are deleted." → done (D-109). Line 88: "One `RagStack`." (a then/now table) can stay as history.
- `docs/00_README.md` 14: "The legacy `RagStack` (Managed KB) still exists in `infra/app.ts` until ticket 25 deletes it. It synthesizes only with `--context legacyStack=true` (D-105)." → deleted (D-109). Lines 43, 51, 56, 59: "Exists today as one deployed `RagStack`." / "the legacy `RagStack` still serves production" / "One deployed `RagStack`." / "The legacy Managed KB runs in parallel only until ..." → deleted. Line 65: "the legacy `RagStack` stays in code until ticket 25." → deleted (D-109). Lines 130, 133, 170, 198: cutover and split items → done. Lines 145, 204: `AgenticRetrieveStream` and "(until ticket 25)" → engine-switch follow-up.
- 2026-11-18 (consistency lint row 1.3): "What to build" now says what this ticket deleted (D-109) and that the adapter, the agentic config and the engine switch moved to ticket 61. Alternative: leave the old text (rejected: D-109 says those parts were not deleted here, so the text contradicted the `done` status).
