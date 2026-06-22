# Library strategy: lean on libraries everywhere; hand-roll only the tiny Result core

The directive for the build is "don't reinvent the wheel — use existing libraries (AWS CDK, etc.)", balanced against the project's anti-over-engineering stance (the `ponytail` skills: prefer stdlib/native, no dependency that does what the platform already does). Scaffolding the skeleton (#3) forced concrete library-vs-hand-roll calls; this records where the line was drawn so later slices apply the same rule.

**Decision — the boundary:** pull in a library when it removes more code than it adds *or* does work the platform already does; hand-roll only small, central, dependency-defining primitives.

Applied to the skeleton:
- **Use libraries (chosen):** `aws-cdk-lib` + `constructs` and the `aws-cdk` CLI (infra); `typescript`; `eslint` + `typescript-eslint` (flat config); `vitest` (unit + fitness); `tsx` (runs the TypeScript CDK entry `infra/app.ts` directly, so there's no separate build step for synth); `boto3` (the bake-off spike, Python). These are the platform/standard tools — reinventing any of them would be the over-engineering the directive warns against.
- **Hand-roll (chosen):** the ~20-line `Result` / discriminated-union error core (`src/core`). An FP library (`neverthrow`, `fp-ts`) would add a dependency and its idioms for *less* code than it saves, and `Result` is the project's invariant-#4 vocabulary — owning it keeps it minimal, AWS-free, and free of an external API we'd have to track.
- **Deliberately NOT used:** `langchain` / `langgraph`. The managed retrieval core (verified agentic runtime operation; launch-week name `AgenticRetrieveStream`) is expected to do multi-hop planning, retrieval, reranking, and synthesis — an orchestration library on top would duplicate the managed service (a `native`/`yagni` violation; see `01_architecture §1`/`§11`). The managed KB *is* the retrieval "library" here.

**Consequences:**
- Future slices follow the same test: a dependency must remove more than it adds and must not duplicate a platform/managed capability. Adapters may import AWS SDKs freely (that's their job, invariant #2); `core`/`modules` stay dependency-light.
- Tooling notes for the skeleton: unit tests are colocated (`src/**/*.test.ts`), fitness tests live in `tests/fitness/*.fitness.test.ts`; the ESLint config is intentionally minimal (only the no-AWS-in-core ban, mirrored by the authoritative file-scan fitness test); the throwaway bake-off lives in `spikes/` and its generated outputs are git-ignored.
- This decision is low-cost to revisit per-case (e.g. adopt a validation lib in an adapter if it earns its place); it is a default, not a prohibition.
