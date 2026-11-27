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

**Classification today** (`src/modules/ports/`):

- `AnswerGenerationPort` is the 1 real seam. Production adapters: `ConverseGeneration` (default) and
  `S3VectorsRetrieval` (`RetrieveAndGenerate`, the rollback).
- Boundary ports: `ExactLookupPort`, `CostGuardPort`, `AuditLogPort`, `FreshnessGatePort`, `GroundingPort`,
  `AnswerabilityPort`, `FeedbackPort`, `ConversationStorePort`, and `NotifyCapPort` and `OpsNotifierPort`
  (`feedback-notify-port.ts`). Each hides DynamoDB,
  Bedrock, CloudWatch or SNS. Their seams are hypothetical; we keep the interface and the fake and do not treat them
  as substitution points.
- Ingestion is Python. GitLab and Confluence are 2 source adapters on 1 engine (`ingestion/common/engine.py`,
  `ingestion/<source>_export/adapter.py`). The engine's S3 store is `ingestion/common/aws_adapters.py`.

`tests/fitness/port-fake-coverage.fitness.test.ts` pins the rule: every port in `src/modules/ports` has a fake in
`src/adapters/fake`. The 2 adapters of `AnswerGenerationPort` share 1 suite in
`src/adapters/bedrock/answer-generation-seam.test.ts`.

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
- 2026-11-27: `adapters.fitness.test.ts` was replaced by `tests/fitness/port-fake-coverage.fitness.test.ts`, which derives the
  port and fake lists from the folders ([D-201](../decision-log.md#d-201)). The rule is unchanged.
