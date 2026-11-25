# Library strategy: lean on libraries everywhere; hand-roll only the tiny Result core

The directive for the build is "don't reinvent the wheel - use existing libraries (AWS CDK, etc.)". This is balanced against the stance of the project against over-engineering (the `ponytail` skills): prefer the standard library and native tools, and add no dependency that does what the platform already does. When we scaffolded the skeleton (#3), we had to decide in concrete cases between a library and our own code. This ADR records where we drew the line, so that later slices apply the same rule.

**Decision - the boundary:** we pull in a library when it removes more code than it adds, *or* when it does work that the platform already does. We write our own code only for small, central primitives that define our dependencies.

Applied to the skeleton:
- **Use libraries (chosen):**
    - `aws-cdk-lib`, `constructs` and the `aws-cdk` CLI for the infrastructure;
    - `typescript`;
    - `eslint` and `typescript-eslint` (flat config);
    - `vitest` for unit tests and fitness tests;
    - `tsx`, which runs the TypeScript CDK entry `infra/app.ts` directly, so synth needs no separate build step;
    - `boto3` for the spike of the measured comparison (Python).

  These are the standard tools of the platform. To reinvent any of them would be the over-engineering that the directive warns about.
- **Write our own code (chosen):** the core for `Result` and for errors as discriminated unions (`src/core`), which is about 20 lines. A library for functional programming (`neverthrow`, `fp-ts`) would add a dependency and its own idioms for *less* code than it saves. `Result` is the vocabulary of invariant #4 in this project. If we own it, it stays minimal and free of AWS. We also do not have to track the API of an outside library.
- **Deliberately NOT used:** `langchain` and `langgraph`. The managed retrieval core is expected to do multi-hop planning, retrieval, reranking and synthesis. (Its verified runtime operation is the agentic one. The name from launch week is `AgenticRetrieveStream`.) An orchestration library on top would duplicate the managed service. That breaks the rules `native` and `yagni` (see `01_architecture §1` and `§11`). Here, the managed KB *is* the retrieval "library".

**Consequences:**
- Future slices follow the same test. A dependency must remove more than it adds. It must not duplicate a capability of the platform or of a managed service. Adapters may import AWS SDKs freely, because that is their job (invariant #2). `core` and `modules` stay light on dependencies.
- Notes on tooling for the skeleton:
    - Unit tests sit next to the code (`src/**/*.test.ts`).
    - Fitness tests live in `tests/fitness/*.fitness.test.ts`.
    - The ESLint config is minimal on purpose. It holds only the ban on AWS in the core. The authoritative fitness test, which scans the files, mirrors that ban.
    - The throwaway spike for the measured comparison lives in `spikes/`. Git ignores its generated outputs.
- This decision is cheap to revisit in single cases. For example, we can adopt a library for validation inside an adapter if it earns its place. It is a default. It is not a ban.

---

**AMENDED 2026-07-12 (architecture rethink) - the ruling on agent frameworks, decided from the functional requirements.**
We re-examined the ruling against the main functional requirements, with the two retrieval candidates of ADR-0015. Every requirement resolves to a **single SDK call** or to a **deterministic workflow**. The single calls are:

- Managed Knowledge Base path: one `AgenticRetrieveStream`;
- S3 Vectors challenger: one `RetrieveAndGenerate`;
- exact lookup: one DynamoDB query;
- Jira: one fetch with a time limit.

The deterministic workflow is the ingestion sync, which Step Functions owns (ADR-0016). Nothing needs an agent loop in our code. So a framework still fails the test of this ADR today.
- **LangChain / LangGraph: still banned.** They duplicate both the managed runtime and Strands. They bring the heaviest set of dependencies, and we have no need for orchestration now.
- **Strands Agents: approved in advance** as the one framework we may use **if and when** a future slice adds a real agent loop with several tools. One example is giving the S3 Vectors challenger multi-hop retrieval in a phase 2. We record this now, so that the choice is already made and we do not argue it again under delivery pressure. Until such a slice exists, the serving path stays free of frameworks.

## Amendment - 2026-11-18 - single-pass retrieval, same ruling

The ruling stands. The text above stays as written. Its examples name the agentic runtime of the Managed Knowledge Base. That runtime is no longer the target.

- **The target calls one SDK operation.** The production engine is S3 Vectors with `RetrieveAndGenerate` (ADR-0017). The legacy `AgenticRetrieveStream` path stays only until the cutover soak ends. Every requirement still resolves to one SDK call or to a deterministic workflow. So no agent framework earns its place.
- **LangChain and LangGraph stay banned. Strands stays approved in advance** for a future loop with several tools (ADR-0017 accepted risk 3). That slice needs its own ADR.
- **The toolchain moved.** The list for the skeleton names tools from the npm era. The repo now uses pnpm 12 (D-46) and current major versions, with TypeScript 6 (D-66). The note about the "spikes/" folder is historical.
- **Update (2026-11-18, doc review): the Converse experiment.** The default path is still one `RetrieveAndGenerate` call. An experiment behind context `generationPath=converse` (off by default, D-100) makes a fixed sequence instead: `Retrieve`, then an optional `Rerank`, then `Converse`. It is a deterministic workflow with no loop, written in one adapter (`src/adapters/bedrock/converse-generation.ts`). So it needs no framework, and the ruling above does not change.
- **Update (2026-11-25, D-127): the legacy `AgenticRetrieveStream` path is deleted.** The sentence "The legacy `AgenticRetrieveStream` path stays only until the cutover soak ends" no longer holds. No code calls `AgenticRetrieveStream` (D-109, D-127). The ruling is unchanged.

## Amendment - 2026-11-25 - no framework is banned by name (owner, D-151)

The owner removed the ban on LangChain and LangGraph: "don't explicitly just ban LangChain. If it's going to be
useful, then it will be good." The text above stays as written; its ban no longer applies.

- **The rule now.** A library or framework earns its place when it removes more code than it adds (AGENTS.md rule 11),
  with the owner's approval. That test applies to every framework the same way.
- **The first reason for the ban is gone.** It said the Managed Knowledge Base's agentic runtime owned the orchestration.
  The Managed KB path was deleted (D-109, D-127) and is closed (D-149).
- **Today's verdict, by the test.** For the 1-call answer path, LangChain would add packages and remove no code
  (`docs/research/why-not-x-and-aws-samples-2026-11-25.md`). Strands stays approved in advance for a future loop.
