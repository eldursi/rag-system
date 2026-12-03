# ADR-0014 - Libraries earn their place; hand-write only the small Result core

- **Status:** accepted. Rewritten 2026-11-27 to state the current rule.

## Rule today

- **The test.** Add a library or framework when it removes more code than it adds, or when it does work the
  platform already does. Ask the owner first (AGENTS.md rule 11). The test applies to every library the same way.
  No framework is banned by name ([D-151](../decision-log.md#d-151)).
- **Hand-written.** Only `Result` and the error unions in `src/core` (`src/core/result/result.ts`). A functional
  library (`neverthrow`, `fp-ts`) would add a dependency and its own idioms to save less code than it costs.
- **Standard tools.** `aws-cdk-lib` and `constructs` for infrastructure, TypeScript, ESLint, Vitest, `tsx` (runs
  `infra/app.ts` with no build step), pnpm, and `boto3` in Python.
  Amendment (D-274, 2026-12-03): `boto3` leaves with the Python ingestion
  ([ADR-0025](0025-ingestion-runs-on-nodejs.md)); the AWS SDK for JavaScript v3 clients replace it.
- **Adapters** may import AWS SDKs freely. `src/core` and `src/modules` stay light on dependencies (AGENTS.md
  rule 3).

**Today's verdict on agent frameworks.** The answer path is a fixed sequence with no loop: retrieve, an optional
rerank, then 1 model call. Ingestion is a deterministic Step Functions workflow (ADR-0016). So a framework such as
LangChain would add packages and remove no code. Strands is the pre-approved choice if a future ADR reopens an
agentic loop (D-142).

## History

- First version: LangChain and LangGraph banned, because the Managed Knowledge Base's agentic runtime owned
  orchestration (D-17).
- 2026-07-12: every requirement resolved to 1 SDK call or a deterministic workflow; Strands approved in advance for
  a future loop.
- 2026-11-18: the target engine calls 1 SDK operation (ADR-0017). The toolchain moved to pnpm (D-46) and
  TypeScript 6 (D-66). The Converse path is a fixed sequence, not a loop (D-100).
- 2026-11-25: the agentic path was deleted (D-127). The owner removed the ban by name (D-151).
