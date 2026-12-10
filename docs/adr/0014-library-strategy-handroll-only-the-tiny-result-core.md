# ADR-0014 - Libraries earn their place; hand-write only the small Result core

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** A library or framework enters the code only when it removes more code than it adds or does work the platform already does, and only the `Result` type and the error unions in `src/core` are hand-written.
- **Decided by:** owner

## Context

Every library adds a dependency to review, update and secure. A library earns that cost only when it replaces more code than it brings in, or when it does work the platform already does.

The system has 2 places where this choice matters. The first is error handling. `Result` is a type that holds either a value or an error, and the error unions are sets of named error shapes. Both live in `src/core/result/result.ts` and `src/core/errors/errors.ts`. A functional library such as `neverthrow` or `fp-ts` offers the same idea, but it brings its own idioms and saves less code than it costs.

The second is orchestration. An agent framework such as LangChain manages loops and tool calls. The answer path here is a fixed sequence with no loop: retrieve, an optional rerank, then 1 model call. Ingestion is a deterministic Step Functions workflow (ADR-0016), which is an AWS service that runs a fixed series of steps. A framework would add packages and remove no code.

## Decision

Add a library or framework when it removes more code than it adds, or when it does work the platform already does. Ask the owner first (AGENTS.md rule 11). The test applies to every library the same way, and no framework is banned by name ([D-151](../decision-log.md#d-151)).

Only `Result` and the error unions in `src/core` are hand-written (`src/core/result/result.ts`).

The standard tools are `aws-cdk-lib` and `constructs` for infrastructure, TypeScript, ESLint, Vitest, `tsx` (runs `infra/app.ts` with no build step) and pnpm. Ingestion calls AWS through the AWS SDK for JavaScript v3 clients, because it runs on Node.js ([ADR-0025](0025-ingestion-runs-on-nodejs.md)).

Adapters can import AWS SDKs freely. `src/core` and `src/modules` stay light on dependencies (AGENTS.md rule 3).

This decision does not set the model or the answer flow. The answer path has no loop. If a future ADR adds an agentic loop, Strands is the pre-approved framework (D-142).

We considered a functional library (`neverthrow`, `fp-ts`). We did not choose it because it adds a dependency and its own idioms to save less code than it costs.

We considered LangChain. We did not choose it because the answer path is a fixed sequence and the ingestion workflow is deterministic, so it adds packages and removes no code.

## Consequences

- `Result` and the error unions are the only hand-written core abstractions. The team maintains them.
- Each new dependency needs the owner's approval and must pass the same test.
- Agent frameworks stay out of the answer path while it has no loop.
- We revisit this decision if a future ADR reopens an agentic loop, or if a library would remove more code than it adds.
