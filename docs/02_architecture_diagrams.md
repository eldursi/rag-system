# Diagrams of sync, cost and deploy

This page draws 5 things that no other page draws:

| Section | What it shows |
|---|---|
| [8. The sync machines, one source](#8-current-the-sync-machines-one-source) | Every Step Functions state of ExportAll and IngestAll for 1 source |
| [9. The answer generation seam](#9-current-the-answer-generation-seam) | What each adapter behind `AnswerGenerationPort` does |
| [10. Cost control](#10-current-cost-control) | The daily cap, the monthly budget and the kill switch |
| [11. Provisioning and deploy-time checks](#11-current-provisioning-and-deploy-time-checks) | What `cdk synth` and the deploy tools check, and where the EU rule is checked |

Every diagram shows the ADR-0017 **S3 Vectors engine**, split into `RagIngestionStack` and
`RagRetrievalStack`. The diagrams describe the code in this repository. The 2 stacks also run in the dev
account: what runs there now is in [Where it runs](system/system-map.md#where-it-runs).

## Status legend

| Label | Meaning |
|---|---|
| **Current** | Built in this repository. Verified locally only, until destination acceptance is recorded. |

Sections 1 to 7 and 13 now live in [System diagrams](system/diagrams.md) and [Architecture overview](01_architecture.md).

## 8. Current - the sync machines, one source

Design 69 v5.3 ([D-133](decision-log.md#d-133)). These are the Step Functions states for 1 source `n` in the
2 sync machines:

- ExportAll: `infra/constructs/export-all-construct.ts`, with the states built by `exportBranch` in
  `infra/constructs/sync-steps.ts`. It runs the sources in parallel.
- IngestAll: `infra/constructs/ingest-all-construct.ts`. It runs the sources 1 after the other.

Every Lambda state calls the same exporter Lambda. Only the engine writes the source record (D-70).

ExportAll, with the states of 1 source `n` and the abort and not-started paths:

**Part 1 of 3 - the hold on the source lock.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    ADD[AddLock-n<br/>acquire export hold, batch plan]
    ACQ{Acquired?-n}
    SKIP1[Skipped-n - no email]
    MAP[ExportBatches-n<br/>inline Map, 1 batch at a time]
    RLF1[ReleaseLockOnFailure-n]
    NF1[NotifyFailure-n]
    FAIL1[Failed-n]

    ADD --> ACQ
    ADD -.refused call,<br/>TooManyRequests.-> SKIP1
    ADD -.other error.-> RLF1
    ACQ -->|held| SKIP1
    ACQ -->|mine| MAP
    ACQ -->|otherwise| RLF1
    RLF1 --> NF1 --> FAIL1
```

**Part 2 of 3 - the batches of 1 source `n`.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    MAP[ExportBatches-n<br/>inline Map, 1 batch at a time]
    BTO[BatchTimedOut-n<br/>batch result complete false - D-136]
    SUM[Summarise-n]
    OUT{SourceOutcome?-n}
    RM[RemoveLock-n - release]
    DONE1[Done-n - ok or incomplete]
    RLF1[ReleaseLockOnFailure-n]
    NF1[NotifyFailure-n]
    FAIL1[Failed-n]

    MAP --> SUM --> OUT
    OUT -->|ok or incomplete| RM --> DONE1
    OUT -->|failed or otherwise| RLF1
    MAP -.batch timeout.-> BTO -.next batch runs.-> MAP
    MAP -.other batch error.-> RLF1
    SUM -.error.-> RLF1
    RLF1 --> NF1 --> FAIL1
```

**Part 3 of 3 - the abort path and what happens after the branches.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    DONE1[Done-n - ok or incomplete]
    SKIP1[Skipped-n - no email]
    FAIL1[Failed-n]
    ROA[ReleaseOnAbort-n<br/>1 per source, in turn]
    NEA[NotifyExportsAborted]
    EAFAIL[ExportAllFailed]
    USABLE{AnyExportUsable?<br/>any source ok<br/>or incomplete}
    START([StartIngestAll<br/>same execution name])
    NNS[NotifyIngestNotStarted]
    INS[IngestAllNotStarted]
    EAF{AnyExportFailed?<br/>ExportAll fails<br/>or succeeds}

    DONE1 --> USABLE
    SKIP1 --> USABLE
    FAIL1 --> USABLE
    EA["Exports - 1 Parallel branch per source<br/>(Parts 1 and 2)"] -.error no branch<br/>catch can take.-> ROA --> NEA --> EAFAIL
    USABLE -->|yes| START
    USABLE -->|no| EAF
    START --> EAF
    START -.ExecutionAlreadyExists.-> EAF
    START -.other error<br/>after retries.-> NNS --> INS
```

IngestAll, with the states of 1 source `n`, run 1 source after the other:

**Part 1 of 4 - input check, lock and start.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    VALID{InputValid?<br/>version 2, 1 entry<br/>per source}
    NIR[NotifyInputRejected]
    IREJ[InputRejected]
    USE{Usable?-n}
    NOTING[NotIngested-n<br/>otherwise: failed<br/>or skipped export]
    ADD2[AddLock-n<br/>acquire ingest hold]
    ACQ2{Acquired?-n}
    SJ[StartIngestionJob-n<br/>ClientToken SHA-256]
    UNEXP[UnexpectedResult-n]
    NF2[NotifyFailure-n]
    SKIP2[Skipped-n - no email]

    VALID -->|no| NIR --> IREJ
    VALID -->|yes| USE
    USE -->|ok or incomplete| ADD2
    USE -->|otherwise| NOTING
    ADD2 --> ACQ2
    ADD2 -.refused call.-> SKIP2
    ADD2 -.other error.-> NF2
    ACQ2 -->|held| SKIP2
    ACQ2 -->|mine| SJ
    ACQ2 -->|default| UNEXP
    UNEXP --> NF2
```

**Part 2 of 4 - the ingestion job and its polling.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    SJ[StartIngestionJob-n<br/>ClientToken SHA-256]
    JS{JobStarted?-n<br/>JobId present}
    WAIT[WaitIngestion-n - 60 s]
    GET[GetIngestionJob-n]
    DONE{IngestionDone?-n}
    UNEXP[UnexpectedResult-n]

    SJ --> JS
    JS -->|yes| WAIT --> GET --> DONE
    JS -->|no| UNEXP
    DONE -->|in progress| WAIT
```

**Part 3 of 4 - faults while the job starts or runs.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    SJ[StartIngestionJob-n<br/>ClientToken SHA-256]
    GET[GetIngestionJob-n]
    RLKB[ReleaseLockKbBusy-n]
    SKIP2[Skipped-n - no email]
    HOLD[NotifyHold-n - 1 email,<br/>lock held until it expires - D-134]

    SJ -.KB busy.-> RLKB --> SKIP2
    SJ -.timeout or server error.-> HOLD
    GET -.timeout or server error<br/>after 4 retries.-> HOLD
```

**Part 4 of 4 - the outcome of the job and the end of the run.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    DONE{IngestionDone?-n}
    EC{ExportWasComplete?-n}
    COMMIT[CommitSource-n<br/>watermark + lock delete]
    PUB[PublishWatermark-n - heartbeat]
    REL[ReleaseLock-n]
    JF[JobFailed-n]
    NF2[NotifyFailure-n]
    RLF2[ReleaseLockOnFailure-n]
    ANYF{AnyFailed?<br/>after the last source}

    DONE -->|COMPLETE,<br/>zero failed documents| EC
    DONE -->|FAILED, STOPPED, failed<br/>documents or no status| JF --> NF2 --> RLF2
    EC -->|yes| COMMIT --> PUB
    EC -->|no| REL
    PUB --> ANYF
    REL --> ANYF
    ANYF -->|a source failed| IFAIL[IngestAllFailed]
    ANYF -->|none| ISUCC[IngestAllSucceeded]
```

**Justification.**

- The watermark heartbeat feeds `SourceFreshnessAlarm-n`, which fires when the heartbeat stops. That 1 alarm
  covers a failed, timed-out, aborted, incomplete or often skipped run, and a schedule that never fired.
- Separate alarms watch each machine's failed, timed-out and aborted executions, and the schedule DLQ.
- A failed source never stops the other one (D-98).
- StartIngestAll runs only when at least 1 export is usable. A held lock or a busy Knowledge Base is a skip,
  not a failure (design 69 D27). ExportAll does not wait for IngestAll.
- A timeout or a server error on StartIngestionJob or GetIngestionJob does not prove that the job stopped. So
  IngestAll sends 1 email and keeps the lock until it expires (D-134). GetIngestionJob has a 30 s timeout and
  retries 4 times first.
- A batch that times out goes to `BatchTimedOut-n`. The later batches run, and the source ends incomplete,
  with no watermark (D-136).
- In ExportAll, an error that no branch catch can take goes to `ReleaseOnAbort-n`, then
  `NotifyExportsAborted`, then `ExportAllFailed`.
- A failed start of IngestAll sends `NotifyIngestNotStarted` and ends in `IngestAllNotStarted`. An
  `ExecutionAlreadyExists` error on that start goes straight to `AnyExportFailed?`.
- In IngestAll, `InputValid?` rejects a bad input with `NotifyInputRejected` and `InputRejected`.

---

## 9. Current - the answer generation seam

What each adapter behind `AnswerGenerationPort` does. Each adapter returns the same Draft. So the Router
and the Answer policy do not change when the adapter changes.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    Q[Query]
    subgraph Now["ConverseGeneration - default, D-100, D-180"]
        HYB[hybrid: embed the question,<br/>QueryVectors vector + keyword<br/>hybrid-retrieval.ts - default]
        SEM[semantic: Retrieve via<br/>knowledge-base-retrieval.ts<br/>retrievalMode semantic]
        RR[optional Rerank eu-central-1<br/>only with rerankerModelArn]
        CNV[Converse<br/>citation markers 1 to k<br/>input-output guardrail in-call]
        HYB --> RR
        SEM --> RR
        RR --> CNV
    end
    subgraph Back["S3VectorsRetrieval - rollback"]
        RAG[RetrieveAndGenerate<br/>top k 12 · deprecated filtered<br/>temperature + max tokens from context<br/>input-output guardrail in-call - D-99]
    end
    D[Draft<br/>text · Evidence · retrieval trace]
    POL[Answer policy]

    Q -->|default| HYB
    Q -.->|semantic| SEM
    Q -.->|generationPath<br/>retrieve-and-generate| RAG --> D
    CNV --> D
    D --> POL
```

**Justification.** Converse with hybrid retrieval is the default (D-180, ADR-0017 amendment of
2026-11-26). Bedrock Knowledge Bases have no hybrid search on S3 Vectors, so the Lambda calls the index
itself. While the full-text field builds, the query runs vector-only and the audit record says
`hybridFallback`. RetrieveAndGenerate is the rollback. It returns cited references only, without scores. The Converse path
traces every retrieved result with its score and a `cited` flag (D-68, D-76, D-100). Its prompt numbers the
passages, and the answer cites them as markers. An unknown marker, or no marker, gives an empty Draft. Then
the Answer policy refuses. Rerank runs in eu-central-1, the only EU Region that has it. Grounding is checked
once, in the Answer policy, never in-call (D-49). The in-call guardrail on both paths does no
grounding (D-99, D-180).

---

## 10. Current - cost control

Every question that passes the freshness gate takes one unit of the
org-wide daily cap (D-53). There is no cheap lane.

**Part 1 of 2 - the daily cap.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    Q[Question] --> GATE[Cost guard: strong read of the kill switch<br/>then 1 conditional counter update]
    KS[(Kill-switch item: engaged)] -.strongly consistent GetItem.-> GATE
    GATE -->|over cap or kill switch| BLOCK[429 - no lookup, no model call]
    GATE -->|under cap| GEN[Exact lookup, generate, Answer policy]
    BLOCK -.CapReached alarm<br/>when over cap.-> OPS[OpsAlerts]
```

**Part 2 of 2 - the monthly budget and the kill switch.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    KS[(Kill-switch item: engaged)]
    PROF[application inference profile<br/>CDK copy of modelArn,<br/>tagged project=rag-system] -.model spend.-> BUD
    BUD[Budgets monthly - user:project rag-system filter<br/>100 percent trips the breaker] --> SNS[SNS] --> CB[Circuit-breaker Lambda]
    BUD -.50 percent, 80 percent,<br/>forecast 100 percent.-> OPS
    DAY[Budgets daily and<br/>anomaly monitor - alert only] -.-> OPS
    CB -.KillSwitchEngaged, BreakerUnrecognised<br/>and CircuitBreakerErrors alarms.-> OPS[OpsAlerts]
    CB -.sets engaged=true.-> KS
```

**Justification.**

- **Org-wide cap only, no per-team breakdown (ADR-0005).**
- The kill switch is a DynamoDB item. The cost guard reads it with a strongly consistent `GetItem` before the
  conditional counter update. The cap stays exact. The gap between the read and the update is 1 round trip
  (ADR-0007 amendment 2026-11-25, D-138).
- Model spend reaches the tag-scoped budget, because each model is called through an application inference
  profile. CDK creates that profile with the tag `project=rag-system` (D-56, D-107, ADR-0018).
- The monthly budget trips the kill switch. The daily budget and the anomaly monitor only alert (D-84).
- `CapReachedAlarm` pages on the first over-cap question (D-94). `BreakerUnrecognisedAlarm` pages when the
  breaker gets a message it cannot read (D-97). `CircuitBreakerErrorsAlarm` pages when the breaker Lambda
  itself fails.
- The monthly budget also notifies OpsAlerts at 50 % and 80 % of actual spend, and at 100 % of forecast spend
  (`infra/constructs/cost-control-construct.ts`). Only the 100 % actual notice trips the kill switch.

---

## 11. Current - provisioning and deploy-time checks

What CDK builds natively, and where the EU residency rule is checked (D-45, D-56, D-67). The KB and the
other resources are native. There are 2 exceptions:

- `TextSearchConfig`, always on, is 1 `AwsCustomResource` that turns on full-text search on the vector
  index (`UpdateMetadataConfiguration`). The native CloudFormation property fails in eu-west-1 with a 403
  (`infra/constructs/s3-vectors-kb-construct.ts`, D-180).
- Context `invocationLogging=on` adds 1 `AwsCustomResource` that sets Bedrock model invocation logging.
  CloudFormation has no resource type for it (`infra/constructs/invocation-logging-construct.ts`, D-153). The legacy custom resources are gone (D-109).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    CTX[CDK context: modelArn, answerabilityModelArn,<br/>apiProtection none or secret-header,<br/>indexWarnAfterHours, generationPath,<br/>retrievalMode, rerankerModelArn,<br/>guardrailTier, embeddingModelArn] --> SYN{cdk synth}
    ENVC[contracts/query-lambda-env.contract.json<br/>every QueryFn env var - D-104] --> SYN
    SYN -->|assertEuModelArn -<br/>eu. only| STACKS[2 stacks: RagIngestionStack,<br/>RagRetrievalStack]
    SYN -->|unknown apiProtection,<br/>generationPath, retrievalMode<br/>or guardrailTier, hybrid without<br/>converse, env var not in the contract| STOP[synth fails]
    STACKS --> NATIVE[S3 Vectors KB, Lambda, API GW, DynamoDB,<br/>Step Functions, Guardrail - native CDK]
    PRE[deploy-dev.sh --preflight /<br/>pnpm run deploy:review] --> RES{check_model_residency<br/>GetInferenceProfile destinations}
    RES -->|all in<br/>ALLOWED_MODEL_REGIONS| DEP[deploy]
    RES -->|any other Region| REF[refuse]
    REV[pnpm run deploy:review -<br/>production] --> IDXM{indexModeVerdict<br/>vector index mode - D-180}
    IDXM -->|ENHANCED, or no<br/>index yet - warn| DEP
    IDXM -->|any other mode| REF
```

**Justification.**

- CloudFormation now supports a Managed Knowledge Base natively (`Type: MANAGED`, ADR-0011 amendment). New
  managed-KB work uses the native type, not a new custom resource.
- An application inference profile has a random ID, so the `eu.` prefix rule cannot see where it routes. The
  deploy tools resolve the profile and refuse a destination outside the EU set.
- The query Lambda's environment comes only from the env contract file. Synth fails on a variable that the
  file does not list. The Lambda fails at cold start when a required variable is missing (D-104).
- The embedding model is context `embeddingModelArn` (default Titan Text Embeddings V2). A change replaces the
  Knowledge Base and needs a full re-ingest (D-22, D-104).
- Hybrid search runs only on an `ENHANCED` vector index. `pnpm run deploy:review` reads the index mode with
  the S3 Vectors SDK and refuses any other mode. On a first deploy there is no index yet, so it only warns
  (`indexModeVerdict`, `scripts/deploy-production.ts`, D-180).
- The dev preflight (`scripts/deploy-dev.sh`, check 4d) reads the live query API. It fails on an `EDGE` API
  without `--context queryApiMigration=regional-first`, because that API needs 2 deploys (D-169).

---

Planned work: see the `Status:` lines of the tickets in `.scratch/architecture-review-2026-11/issues/`.
