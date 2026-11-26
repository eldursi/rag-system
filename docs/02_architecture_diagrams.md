# Diagrams of sync, cost and deploy

This page draws 5 things that no other page draws:

| Section | What it shows |
|---|---|
| [8. The sync machines, one source](#8-current-the-sync-machines-one-source) | Every Step Functions state of ExportAll and IngestAll for 1 source |
| [9. The answer generation seam](#9-current-the-answer-generation-seam) | What each adapter behind `AnswerGenerationPort` does |
| [10. Cost control](#10-current-cost-control) | The daily cap, the monthly budget and the kill switch |
| [11. Provisioning and deploy-time checks](#11-current-provisioning-and-deploy-time-checks) | What `cdk synth` and the deploy tools check, and where the EU rule is checked |
| [12. Planned tickets](#12-planned-tickets-that-will-change-these-diagrams) | The tickets that will change these diagrams |

Every diagram shows the ADR-0017 **S3 Vectors engine**, split into `RagIngestionStack` and
`RagRetrievalStack`. The diagrams describe the code in this repository. The 2 stacks also run in the dev
account: what runs there now is in [Where it runs](system/system-map.md#where-it-runs).

## Status legend

| Label | Meaning |
|---|---|
| **Current** | Built in this repository. Verified locally only, until destination acceptance is recorded. |
| **Planned** | A ticket in `.scratch/architecture-review-2026-11/issues/` that is not built yet, or is built and waits for its live proof. |

## Sections 1 to 7 and 13 moved

These sections drew the same things as other pages. Each line says where the picture is now.

| Was | Now |
|---|---|
| 1. Four-plane architecture at a glance | [Architecture overview](01_architecture.md), section 1 |
| 2. Plane 1, change-only source sync | [System diagrams](system/diagrams.md), section 4 (part 2) and section 6 (part 1); for a person: [Journey 2](system/journey-content-owner.md) |
| 3. Plane 2, processing and indexing | [System diagrams](system/diagrams.md), section 4 (part 3) and section 6 |
| 4. Plane 3, the Query pipeline | [System diagrams](system/diagrams.md), section 5; for a person: [Journey 1](system/journey-employee.md) |
| 5. Plane 4, serving | [System diagrams](system/diagrams.md), section 5 (parts 1 and 4); for a person: [Journey 1](system/journey-employee.md) |
| 6. System context | [System diagrams](system/diagrams.md), section 1 |
| 7. Component and adapter structure | [System diagrams](system/diagrams.md), section 2 |
| 13. The stack set | [System diagrams](system/diagrams.md), section 3 (part 11) |

---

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
    subgraph Now["S3VectorsRetrieval - default"]
        RAG[RetrieveAndGenerate<br/>top k 12 · deprecated filtered<br/>temperature + max tokens from context<br/>input-output guardrail in-call - D-99]
    end
    subgraph Next["ConverseGeneration - generationPath converse, D-100"]
        RET[Retrieve via<br/>knowledge-base-retrieval.ts]
        RR[optional Rerank eu-central-1<br/>only with rerankerModelArn]
        CNV[Converse<br/>citation markers 1 to k]
        RET --> RR --> CNV
    end
    D[Draft<br/>text · Evidence · retrieval trace]
    POL[Answer policy]

    Q -->|default| RAG --> D
    Q -->|converse| RET
    CNV --> D
    D --> POL
```

**Justification.** RetrieveAndGenerate returns cited references only, without scores. The Converse path
traces every retrieved result with its score and a `cited` flag (D-68, D-76, D-100). Its prompt numbers the
passages, and the answer cites them as markers. An unknown marker, or no marker, gives an empty Draft. Then
the Answer policy refuses. Rerank runs in eu-central-1, the only EU Region that has it. Grounding is checked
once, in the Answer policy, never in-call (D-49). The in-call guardrail on RetrieveAndGenerate does no
grounding (D-99).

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
other resources are native. The 1 exception is opt-in. Context `invocationLogging=on` adds 1
`AwsCustomResource` that sets Bedrock model invocation logging. CloudFormation has no resource type for it
(`infra/constructs/invocation-logging-construct.ts`, D-153). The legacy custom resources are gone (D-109).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    CTX[CDK context: modelArn, answerabilityModelArn,<br/>apiProtection none or secret-header,<br/>indexWarnAfterHours, generationPath,<br/>rerankerModelArn, guardrailTier,<br/>embeddingModelArn] --> SYN{cdk synth}
    ENVC[contracts/query-lambda-env.contract.json<br/>every QueryFn env var - D-104] --> SYN
    SYN -->|assertEuModelArn -<br/>eu. only| STACKS[2 stacks: RagIngestionStack,<br/>RagRetrievalStack]
    SYN -->|unknown apiProtection,<br/>generationPath or guardrailTier,<br/>env var not in the contract| STOP[synth fails]
    STACKS --> NATIVE[S3 Vectors KB, Lambda, API GW, DynamoDB,<br/>Step Functions, Guardrail - native CDK]
    PRE[deploy-dev.sh --preflight /<br/>pnpm run deploy:review] --> RES{check_model_residency<br/>GetInferenceProfile destinations}
    RES -->|all in<br/>ALLOWED_MODEL_REGIONS| DEP[deploy]
    RES -->|any other Region| REF[refuse]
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

---

## 12. Planned - tickets that will change these diagrams

Not built, or built with the live proof open (the box says which). Each box names the diagram it will change. "Query sequence" is [System diagrams](system/diagrams.md) section 5. "Context view" is its section 1.

**Part 1 of 4 - the path to the verified dev deploy (00f).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart LR
    T21[21 - retrieval accuracy: query rewriting and reranking on evidence<br/>live A/B of the 2 paths - section 9]
    T13[13 - golden set and bars]
    T00F[00f - verified dev deploy in a new account]
    T14[14 - model choice by measurement]
    T39[39 - exact-ID metadata filter<br/>code built D-166, live test open]
    T42[42 - answerability judge on evidence - query sequence]
    T73[73 - AgentCore Evaluations, step 3 calibration]
    T13 --> T14
    T13 --> T21 --> T00F
    T13 --> T42
    T13 --> T73
    T14 --> T00F
    T39 --> T00F
    T42 --> T00F
```

**Part 2 of 4 - the path to production go-live (34).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart LR
    T13[13 - golden set and bars]
    T14[14 - model choice by measurement]
    T02[02 - verify tagged model spend]
    T34[34 - production go-live]
    T02 --> T34
    T13 --> T34
    T14 --> T34
```

**Part 3 of 4 - tickets with no blocker, and the one that waits for the owner.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart LR
    T68[68 - query role and output filters - query sequence<br/>built D-164, dev smoke test open]
    T75[75 - cost of each request in the audit record - query sequence]
    T76[76 - own MCP server, later - context view]
    T77[77 - Backstage to API auth with Entra ID, research - query sequence]
    OWN[owner details of the Backstage auth setup]
    OWN --> T77
```

**Part 4 of 4 - waiting for an owner decision or the next phase.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart LR
    OWN2[owner decision]
    T55[55 - floods below the cap and per-caller fairness - query sequence]
    T57[57 - GitLab discovery by group, future proposal - ingestion]
    T62[62 - images and diagrams in the corpus, next phase - ingestion]
    T78[78 - branch preview stacks, design review - context view]
    OWN2 --> T55
    OWN2 --> T57
    OWN2 --> T62
    OWN2 --> T78
```

**Justification.** The blockers come from each ticket's `Blocked by` line in
`.scratch/architecture-review-2026-11/issues/` (read 2026-11-26). Ticket 56 is done and deleted, so it no longer blocks 00f.
Tickets 68, 75 and 76 have no blocker.
Ticket 77 waits for the owner's details, not for a ticket. Ticket 73 waits for ticket 13 in its step 3 only.
Not drawn here: tickets 64, 69 and 71 are built and the diagrams already show them; only their dev proof is open
(the deployer). Tickets 33, 60, 63, 66 and 67 change no diagram: they are data-inventory, account and cost-tag
work for a human.
