# ADR-0012 - Split the adapter rule: boundary ports and real seams

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** Every AWS or SaaS dependency of `src/core` and `src/modules` sits behind a boundary port with exactly 1 production adapter and 1 fake, and a port counts as a real seam only when it has 2 or more production adapters.
- **Decided by:** owner

## Context

A port is a code interface that hides 1 outside system. An adapter connects a port to that system. A fake is a test
double, not a production adapter. A seam is a place where one implementation can be replaced by another.

The system keeps AWS and SaaS products out of `src/core` and `src/modules`. Each such dependency sits behind a port
with no AWS types, so the core stays testable. A single rule, "every port has 2 or more adapters", mixes 2 separate
concerns: keeping AWS out of the core, and real substitution in production.

The rule breaks when a fake is counted as the second adapter. For example, `AnswerGeneration` has 1 production adapter
(`ConverseGeneration`) and 1 fake. That is "1 real adapter plus a fake", which only looks like a seam. A fitness test
that counts the fake reports a seam that does not exist, and a reader plans a substitution that no production code
supports.

The cost is a wrong picture of the architecture. The test passes, and the code claims flexibility it does not have.

## Decision

2 checks apply:

1. **Boundary port.** Every dependency of `src/core` or `src/modules` on AWS or a SaaS product sits behind an
   interface with no AWS types. It has exactly 1 production adapter and 1 fake. This keeps AWS out of the core and
   keeps the code testable.
2. **Real seam.** A port is a real seam only if it has 2 or more production adapters. A fake never counts.
   No port is a real seam.

The boundary ports are in `src/modules/interfaces/`: `AnswerGeneration`, `CostGuard`, `AuditLog`, `FreshnessCheck`,
`Grounding`, `NonAnswerCheck`, `Feedback` and `ConversationStore`. Each hides DynamoDB, Bedrock or CloudWatch.
`AnswerGeneration` has 1 production adapter, `ConverseGeneration`; a second engine is a new adapter behind it. The
seams of these ports are hypothetical: the interface and the fake stay, and they are not substitution points. An
EventBridge Pipe sends the feedback email, so no SNS port exists.

Ingestion is TypeScript ([ADR-0025](0025-ingestion-runs-on-nodejs.md)). GitLab and Confluence are 2 scope adapters
(`GitLabScopeAdapter` in `ingestion/core/gitlab-scope-adapter.ts`, `ConfluenceScopeAdapter` in
`ingestion/core/confluence-scope-adapter.ts`) on 1 engine, `runScope` (`ingestion/core/scope-run.ts`). The engine's S3
adapters are `CorpusStore` (`ingestion/aws/corpus-store.ts`) and `StateStore` (`ingestion/aws/state-store.ts`). The
code lives in `ingestion/core`, `ingestion/sources` and `ingestion/aws`.

`tests/architecture/interface-fake-coverage.architecture.test.ts` pins the rule: every interface in
`src/modules/interfaces` that declares a method has a fake in `src/implementations/fake`. It derives the port and fake
lists from the folders. `ConverseGeneration` and `FakeAnswerGeneration` share 1 suite in
`src/implementations/bedrock/answer-generation-fake-contract.test.ts`, so the fake keeps the real Draft shape.

We considered 1 rule that counts a fake as a second adapter. We did not choose it because it merges the boundary
concern with the seam concern, and it reports seams that production code does not have.

## Consequences

- A fake never makes a port a real seam, so the fitness test does not report false seams.
- Every boundary port needs 1 production adapter and 1 fake. The architecture test fails when a fake is missing.
- No port is a real seam today, so no port promises substitution in production.
- A second production adapter turns a boundary port into a real seam. Ingestion has this for sources: 2 scope adapters
  on 1 engine.
- We revisit this decision if the fitness test cannot tell a fake from a production adapter, or if a port gains 2
  production adapters and needs its own check.
