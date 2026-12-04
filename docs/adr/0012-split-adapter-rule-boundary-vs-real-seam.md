# ADR-0012 - Split the adapter rule: boundary ports and real seams

- **Status:** accepted. Rewritten 2026-11-27 to state the current rule.

A port is a code interface that hides 1 outside system. An adapter connects a port to that system. A fake is a test
double, not a production adapter.

## Rule today

2 checks replace the old rule "every port has 2 or more adapters":

1. **Boundary port.** Every dependency of `src/core` or `src/modules` on AWS or a SaaS product sits behind an
   interface with no AWS types. It has exactly 1 production adapter and 1 fake. This keeps AWS out of the core and
   keeps the code testable.
2. **Real seam.** A port is a real seam only if it has 2 or more production adapters. A fake never counts.
   No port is a real seam today.

**Classification today** (`src/modules/interfaces/`):

- Boundary ports: `AnswerGeneration` (1 production adapter, `ConverseGeneration`, since
  [D-203](../decision-log.md#d-203); a second engine is a new adapter behind it), `CostGuard`, `AuditLog`, `FreshnessCheck`, `Grounding`,
  `NonAnswerCheck`, `Feedback`, and `ConversationStore`. Each hides DynamoDB,
  Bedrock or CloudWatch (no SNS since D-270). Their seams are hypothetical; we keep the interface and the fake and do not treat them
  as substitution points.
- Ingestion is TypeScript ([ADR-0025](0025-ingestion-runs-on-nodejs.md)). GitLab and Confluence are 2 scope adapters
  (`GitLabScopeAdapter` in `ingestion/core/gitlab-scope-adapter.ts`, `ConfluenceScopeAdapter` in
  `ingestion/core/confluence-scope-adapter.ts`) on 1 engine, `runScope` (`ingestion/core/scope-run.ts`). The engine's S3
  adapters are `CorpusStore` (`ingestion/aws/corpus-store.ts`) and `StateStore` (`ingestion/aws/state-store.ts`).

Amendment (D-274, 2026-12-03): ingestion moves to TypeScript on Node.js ([ADR-0025](0025-ingestion-runs-on-nodejs.md)).
The 2 source adapters and 1 engine stay; the files move to `ingestion/core`, `ingestion/sources` and `ingestion/aws`.

Amendment (D-270): the `feedback-notify.ts` example (`NotifyCap`, `OpsNotifier`) is gone. An EventBridge Pipe now sends the feedback email.

`tests/architecture/interface-fake-coverage.architecture.test.ts` pins the rule: every interface in
`src/modules/interfaces` that declares a method has a fake in `src/implementations/fake`. `ConverseGeneration` and
`FakeAnswerGeneration` share 1 suite in `src/implementations/bedrock/answer-generation-fake-contract.test.ts`, so the fake keeps the real Draft shape.

## Why

The first fitness test counted a fake as the second adapter. That mixed 2 concerns: keeping AWS out of the core (a
boundary concern) and real substitution in production (a seam). "1 real adapter plus a fake" only looks like a seam.

## History

- First version: `RetrievalPort` was a real seam with 2 engines under comparison (D-04).
- 2026-07-17: the TypeScript `IngestionSourcePort` (`src/modules/ports/ingestion-source-port.ts`) was deleted: it
  had no production adapter. Python owned ingestion, with Protocols in `ingestion/common/ports.py`.
- 2026-11-18: Confluence became a custom exporter on the shared engine (D-50). `ingestion/common/ports.py` was
  deleted (D-88). `RetrievalPort` became `AnswerGenerationPort` (D-68). Jira and `LiveDataPort` were deleted (D-47).
- 2026-11-25: `BedrockRetrieval`, the legacy `RagStack` and `NoopFeedback` were deleted (D-109, D-127).
- 2026-11-27: `adapters.fitness.test.ts` was replaced by `tests/architecture/interface-fake-coverage.architecture.test.ts`, which derives the
  port and fake lists from the folders ([D-201](../decision-log.md#d-201)). The rule is unchanged.
- 2026-11-27: the `RetrieveAndGenerate` rollback adapter was deleted, so `AnswerGenerationPort` became a boundary
  port with 1 production adapter ([D-203](../decision-log.md#d-203)).
