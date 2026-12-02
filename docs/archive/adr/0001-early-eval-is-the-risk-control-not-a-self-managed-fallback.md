# ADR-0001 - No self-managed search pipeline as a fallback

> **Status: retired 2026-12-02; superseded by [ADR-0017](../../adr/0017-owner-selects-s3-vectors-two-stack-target.md), [ADR-0012](../../adr/0012-split-adapter-rule-boundary-vs-real-seam.md).**
> The rule against a self-managed fallback moved to ADR-0017. The answer port rule is in ADR-0012. This page is kept for old links.

- **Status:** superseded in part. The "early eval gate" is no longer the plan. The rule against a self-managed
  fallback still holds.

## Rule today

- **No self-managed fallback.** Bedrock Knowledge Bases chunk, embed and index the corpus. We do not build or
  keep a second, self-managed pipeline (chunking, embeddings, vector store) as a contingency. That work is a
  second product.
- **1 answer port.** `AnswerGeneration` (`src/modules/interfaces/answer-generation.ts`) hides the answer
  backend. It has 1 production adapter, `ConverseGeneration`, and a fake. A swap to another managed backend is a
  new adapter (ADR-0012).
- **No early eval gate.** The owner chose the engine without a measured comparison (ADR-0017). The eval harness
  in `eval/` is a regression signal, not a release gate (`eval/AGENTS.md`).

## What no longer holds

The first version said a week-one eval on the Managed Knowledge Base was the risk control. That engine is
deleted, and no measured gate ran before the build.

## History

- First version: the Managed Knowledge Base is the engine; an early eval in week one is the risk control.
- 2026-07-14: the owner chose S3 Vectors without a bake-off (ADR-0017, D-03).
- 2026-11-18: `RetrievalPort` became `AnswerGenerationPort`, now named `AnswerGeneration` (D-68). Evaluation runs only through `/query` (D-83).
- 2026-11-25: the Managed Knowledge Base engine and `BedrockRetrieval` were deleted (D-109, D-127).
- 2026-11-26: `ConverseGeneration` with hybrid search became the default path ([D-180](../../decision-log.md#d-180)).
- 2026-11-27: the eval general-use gate code was deleted ([D-184](../../decision-log.md#d-184)).
- 2026-11-27: the `RetrieveAndGenerate` rollback adapter `S3VectorsRetrieval` was deleted ([D-203](../../decision-log.md#d-203)).
