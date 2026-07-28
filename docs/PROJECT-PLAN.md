# Project Plan - RAG System (S3 Vectors engine, deploy → cutover → beyond)

The execution board for the RAG system. This file is the **single source of truth for
progress** - the one place to answer "where are we?" at a glance. Prose rationale lives in
`docs/10_next_phase_vertical_slices.md` (the active plan) and the ADRs; this file tracks
*state*. Keep it in sync with reality on every slice.

**Status key:**
- `TODO` - not started.
- `IN PROGRESS` - being worked now.
- `CODE-COMPLETE` - built, committed, green through `npm run check` + Python tests, but **not
  live-verified** (rag-system's dominant state: the S3 Vectors engine is built in code and has
  never touched a real AWS account). A `CODE-COMPLETE` task is not `DONE` - it still owes a live proof.
- `DONE` - built **and** live-verified, with evidence recorded (in `docs/STEP0_CONSOLE_GATE.md`
  for deploy proofs).
- `BLOCKED` - waiting on an external input (AWS account, a real token, an owner decision).
- `PARKED` - deliberately deferred per an ADR/owner direction; not lost, not next.

> Inspired by the sibling `project-agent` board. Adapted to rag-system's discipline: **one slice
> per session** (`CLAUDE.md` working agreement), green checkpoint = `npm run check`
> (tsc → eslint → vitest → cdk synth) **+** `cd ingestion && python3 -m unittest discover -s tests -t .`,
> deploy is **local → dev only** (`cdk synth` → `cdk diff --context env=dev` →
> `cdk deploy --context env=dev`); prod is **GitLab CI only** with a manual `cdk diff` gate.

---

## How this plan is executed (the loop protocol)

Each working session:
1. Pick the **next `TODO` task** in order, respecting dependencies. The critical path (Epics 1→4)
   is strictly sequential; nothing in it parallelizes because each slice's first dev deploy is
   what unblocks the next.
2. Mark it `IN PROGRESS` here. **Touch only what the slice owns** (working agreement).
3. Implement (or, for the deploy epics, *deploy and observe*). Every `[VERIFY]` unknown is
   resolved in the **real construct's first dev deploy**, not a throwaway spike (owner directive,
   ADR-0017 / docs/10). Record each live shape in `docs/STEP0_CONSOLE_GATE.md` as it is proven.
4. Run the green checkpoint. Never leave red. Never deploy without showing `cdk diff`.
5. Update this file: status + a one-line dated result. Add any hard-to-reverse + surprising
   decision to `docs/decision-log.md` (and an ADR if it clears that bar).

**Sequencing rationale (ADR-0017, docs/10):** functional-first. A colleague getting a cited
answer from a real doc beats every non-functional concern. Slices 1→4 make the system work and
retire the legacy engine; hardening (mostly already built) and the feature backlog come after the
cutover. Evaluation, reranking, and orchestration polish are explicitly last.

**Guardrails (hard invariants, `CLAUDE.md`):** eu-west-1 only · no AWS SDK in `src/core`/`src/modules`
· `RetrievalPort` stays a real seam (two production adapters) · `Result` unions, no cross-boundary
throws · `maxAgentIteration` always bounded · cost control org-wide only · corpus employee-readable
only · `*.fitness.test.ts` off-limits.

---

## Epic overview

| Epic | Theme | Deploy? | Status |
|---|---|---|---|
| **1** | IngestionStack - documents become a searchable S3 Vectors index (Slice 1) | ✅ deployed dev 2026-07-28 | `IN PROGRESS` (KB+ingest+retrieve LIVE; 1.3 sidecar + 1.5 IAM open) |
| **2** | RetrievalStack + adapter - questions become cited answers (Slice 2) | ✅ deployed dev 2026-07-28 | `IN PROGRESS` (grounded+refusal LIVE on Sonnet 4.5; Haiku access pending) |
| **3** | Real documents, real access (Slice 3) | dev deploy | `BLOCKED` (real CIDRs/token) |
| **4** | Cutover - one engine, reversibly (Slice 4) | flip endpoint, delete `RagStack` | `BLOCKED` (on 1–3 + owner go/no-go) |
| **H** | Hardening + quality (docs/10 list) | with the slices | `DONE` items 1–7 · item 8 `BLOCKED` |
| **E** | Evaluation harness + LLM judge | CI gate | `PARKED` (gates org-wide rollout only) |
| **S** | Stretch / feature backlog (from `project-agent`) | post-cutover | `PARKED` (see `docs/plans/`) |

**The one gating action:** Epic 1's first dev deploy. It resolves the code `[VERIFY]` markers and
unblocks everything downstream. Nothing has touched a real AWS account since the legacy `RagStack`
proof (2026-06-23).

---

## Epic 1 - IngestionStack: documents become a searchable index (Slice 1)

**Goal:** deploy `IngestionStack` to dev, index the sample corpus into the S3 Vectors KB, and get
a console `Retrieve` returning cited chunks. The first deploy *is* the verification.
Code: `infra/ingestion-stack.ts`, `infra/constructs/s3-vectors-kb-construct.ts`, the exporters.

### 1.0 - Stack namespacing for the shared account · `DONE` (2026-07-28)
- Renamed the target stacks `RagIngestionStack` / `RagRetrievalStack` (D-21) so they don't collide
  with project-agent's live `IngestionStack` in shared account 284455008985. `cdk list` + synth green;
  `RagIngestionStack` confirmed non-existent in CloudFormation (fresh create).

### 1.1 - Pre-deploy account readiness · `BLOCKED` (owner console action)
- **Task:** account 284455008985 / eu-west-1 confirmed reachable (SSO OK via the shared profile).
  **Still needs the owner to enable Bedrock model access** for **Titan Text Embeddings V2** (KB
  creation embeds with it) and a **Haiku-class model via its `eu.` inference profile** (slice-2
  generation) - Console → Bedrock → Model access, eu-west-1. Confirm S3 Vectors is enabled.
- **Acceptance:** model access granted (without Titan V2, `RagIngestionStack` KB creation fails).

### 1.2 - Deploy RagIngestionStack to dev + record live shapes · `DONE` (2026-07-28)
- Deployed to acct 284455008985. **S3 Vectors KB lifecycle live-proven** (VectorBucket + Index + KB
  ACTIVE + 2 data sources AVAILABLE, native - no custom-resource Lambda). Clean `cdk destroy` proven
  (vector bucket deletes only when index empty). Evidence in `STEP0_CONSOLE_GATE.md`. Resolves the
  `[VERIFY]`s in `s3-vectors-kb-construct.ts` (items 1/7/10). Live finding + fix: **2048-byte
  filterable-metadata cap** → mark `AMAZON_BEDROCK_TEXT`/`_METADATA` non-filterable (D-22).

### 1.3 - Sidecar / freshness metadata contract · `DONE` (2026-07-28)
- **Root cause:** the dev seed (`sample-corpus/` via BucketDeployment) shipped raw `.md` with NO
  `.metadata.json` sidecars, so `numberOfMetadataDocumentsScanned: 0`. The real GitLab exporter
  writes sidecars; the seed didn't. **Fix:** `scripts/gen-seed-sidecars.mjs` generates faithful
  sidecars (byte-matching `common/metadata.py`) for the sample corpus.
- **Live-proven after re-ingest:** `metadataDocumentsScanned: 11`; vectors carry
  `title`/`modified_at`(NUMBER)/`deprecated`(BOOLEAN)/`url` - resolves the `metadata.py:18`
  `[VERIFY]` (S3 Vectors DOES index NUMBER/BOOLEAN). `/query` citations now carry title + modifiedAt.
  Deprecation suppression proven: a `status: deprecated` legacy doc is filtered out of retrieval
  (answer cites only the current doc). Resolves the `s3-vectors-retrieval.ts` + `compose.ts` `[VERIFY]`.

### 1.4 - Index the sample corpus + Retrieve · `DONE` (2026-07-28)
- `StartIngestionJob` indexed the seed corpus **10/10, 0 failed**; live `Retrieve` for "incident
  response process" returned the correct doc top (score 0.732) with cited S3 URIs.

### 1.5 - Tighten KB service-role IAM · `DONE` (2026-07-28)
- KB role narrowed from `s3vectors:*` to the explicit 7-action CRUD+query set (Get/Put/Delete/List/Query
  Vectors + GetIndex + GetVectorBucket), still resource-scoped to our bucket+index. **Verified live:**
  re-ingest COMPLETE 0-failed (Put/Get/Delete/List) + smoke OK (Query). Corpus read already scoped to
  the indexed prefixes only.
- **Remaining documented-as-necessary wildcards** (NOT tightenable): the query Lambda's
  `foundation-model/*` (the `eu.` profile routes across EU regions) and the legacy managed path's
  `AgenticRetrieveStream` on `*` (the action has no resource-level support). Left as-is with comments.

*Epic done when:* dev deploy indexes the corpus into the S3 Vectors KB, console `Retrieve` returns
cited chunks, evidence recorded, fitness tests green (region pin, two-stack ownership, prod RETAIN).

---

## Epic 2 - RetrievalStack + adapter: questions become cited answers (Slice 2)

**Goal:** deploy `RetrievalStack`, prove the six live checks. Imports IngestionStack exports only.
Code: `infra/retrieval-stack.ts`, `src/adapters/bedrock/s3-vectors-retrieval.ts`.

### 2.1 - Read the `eu.` inference-profile ARN live · `DONE` (2026-07-28)
- Read live: `eu.anthropic.claude-haiku-4-5-...` and `eu.anthropic.claude-sonnet-4-5-...`. **Haiku 4.5
  model access is NOT enabled** (marketplace-subscription error on direct invoke); **Sonnet 4.5 IS
  enabled**, so `MODEL_ARN` currently = the Sonnet profile. `[OWNER]` enable Haiku 4.5 → swap `MODEL_ARN`.

### 2.2 - Deploy RagRetrievalStack + live checks · `IN PROGRESS` (2026-07-28)
- **DONE:** deployed (39 resources); **grounded cited answer** live (`refused:false`, 1 citation),
  **honest refusal** live (`refused:true`), **IP allowlist** proven (caller `/32` passed), response
  v2 shape present. Audit rows written (`/rag/audit-retrieval`).
- Fixes from this deploy: `bedrock:GetInferenceProfile` IAM (D-23); default generation prompt to
  Bedrock's own so citations populate (D-23 - custom template returned 0 `retrievedReferences` → refusal).
- **Kill-switch 429 PROVEN live (2026-07-28):** engaged the DynamoDB kill-switch item → `/query`
  returned HTTP 429 `cost/kill-switch`; disengaged → HTTP 200 cited answer. This exercises the same
  cost-block 429 path the daily over-cap uses. 403 off-allowlist is pinned by fitness tests
  (single allowlisted test IP makes a live 403 awkward); over-cap needs ~2000 queries (impractical).

*Epic done when:* generation runs on the owner-approved model (Haiku 4.5 access) - the only remaining item.

---

## Epic 3 - Real documents, real access (Slice 3)

**Goal:** first real sync into both engines from a normal office machine.

### 3.1 - Real CIDRs + real GitLab source · `BLOCKED`
- **Task:** real office/VPN CIDRs (`allowedCidrs`); 1–2 employee-readable GitLab repos with the
  source owner's OK (ADR-0010) via `gitlabProjects` (`.md`-only, owner constraint); real PAT into
  the secret. Resolves `[VERIFY]` placeholders in `app.ts` + `query-api-construct.ts`.
- **Acceptance:** first real sync indexes real docs into **both** engines.

### 3.2 - Spot-check real answers · `TODO`
- **Task:** ask a real question about a real internal doc from an office machine, on both engines.
- **Acceptance:** a working cited answer returns.

*Epic done when:* a real question about a real doc returns a working cited answer from a normal
office machine.

---

## Epic 4 - Cutover: one engine, reversibly (Slice 4)

**Goal:** retire the legacy Managed KB engine (ADR-0017).

### 4.1 - Freeze corpus + snapshot manifest · `TODO`
- **Task:** record object SHAs, commit IDs, ingestion-job IDs - prove both engines indexed
  identical content.
- **Acceptance:** snapshot manifest recorded.

### 4.2 - ~30-question cutover spot check · `BLOCKED`
- **Task:** run ~30 real questions through **both** `/query`s (legacy Managed KB vs S3 Vectors);
  owner judges answers/citations/refusals; **written go/no-go**.
- **Acceptance:** owner decision recorded. (No-go likely reopens ADR-0017 risk 3, multi-hop.)

### 4.3 - Flip + soak + delete · `TODO`
- **Task:** on go, flip the client endpoint (one-step reversible - rollback = flip back); `RagStack`
  runs dark ~2 weeks; then deletion dry-run on dev copies, then destroy `RagStack` + delete
  `ManagedKbConstruct`, the custom-resource Lambda, the old adapter paths; update ADR-0017 + docs.
- **Acceptance:** users on the S3 Vectors engine; the old engine is gone.

*Epic done when:* users are on the S3 Vectors engine and the old engine is gone.
**The system is functionally complete here.**

---

## Epic H - Hardening + quality (docs/10 list)

Built and committed on `feat/pre-gate-implementation`, each Codex-reviewed, each green in code.
`CODE-COMPLETE` until the slice-1 deploy exercises them end to end.

| # | Item | Status |
|---|---|---|
| 1 | Standard Step Functions sync workflow (`aa13a32`) | `CODE-COMPLETE` |
| 2 | Ops alarms + explicit log retention (`ca40b1c`) | `CODE-COMPLETE` |
| 3 | Response v2 (`lane`/`latencyMs`/`traceId`, `degraded`/`contextUsagePercent`) (`02132df`) | `CODE-COMPLETE` |
| 4 | Query console UI - framework-free static (`02132df`); shadcn/React deferred → Epic S | `CODE-COMPLETE` |
| 5 | Freshness (`modified_at` + `deprecated` suppression) (`881fb7a`) | `CODE-COMPLETE` |
| 6 | Chunk metadata in the model's context (`8d8fc48`) | `CODE-COMPLETE` |
| 7 | Jira live tier wiring - fail-soft, `liveDegraded` audited (`bad865f`) | `CODE-COMPLETE` (OFF until Jira env set) |
| 8 | First-bill cost reconciliation (ADR-0006) | `BLOCKED` (needs a real deploy + bill) |

---

## Epic E - Evaluation harness + LLM judge  ·  `PARKED` (baseline measured 2026-07-28)

Scaffold + live runner exist (`eval/`). Un-parks to gate **org-wide** rollout (not the pilot/cutover),
per ADR-0002. **Live baseline on the deployed system (9-case starter golden set, `npm run eval:live`):
retrieval categories 7/7 every run (factual 2/2, exact-identifier 3/3, multi-hop 2/2); refusal
category is NON-DETERMINISTIC (0-2 of 2), so overall swings ~78-100%.**

- **Finding (2026-07-28):** the refusal misses are **model soft-refusals shipped as answers**: asked
  for out-of-corpus data (revenue, CEO address), the model sometimes hard-refuses (no citations →
  `refused:true`) and sometimes honestly says "I could not find… the docs have no financial data"
  (SAFE - no hallucination) but the app returns `refused:false` with a low-relevance citation, because
  that "I don't know" text is itself grounded so the grounding gate passes it. This is the known
  uncalibrated-threshold / non-deterministic-refusal issue (ADR-0008). **Retrieval accuracy is
  perfect on the starter set; refusal reliability is the gap.** The principled fix is E2 (threshold
  calibration) + E3 (LLM-judge) - NOT fragile phrase-matching that would risk the refusal invariant.
- **E1** - owner-curated golden set (expand the 9-case starter to ~100-150 real cases). `TODO`
- **E2** - calibrated numeric per-category bars. `TODO`
- **E3** - LLM-judge answer-quality layer (also catches the soft-refusal gap above). `TODO`
- **E4** - wire as the launch-gate CI check (harvested regression gate). `TODO`

---

## Epic S - Stretch / feature backlog (inspired by `project-agent`)  ·  `PARKED`

Capabilities the sibling `project-agent` has that rag-system lacks. **Not next** - the cutover
comes first (ADR-0017). Each item that gets picked up gets a `docs/plans/<name>-plan.md`
("proposal, not yet built") and, if it crosses an invariant, a new ADR **before** any code.

| ID | Capability | Notes / blocker | Plan doc |
|---|---|---|---|
| **S1** | Multi-turn conversational follow-ups | Biggest UX gap; needs a conversation store + turn routing. `RETRIEVAL_BACKEND` seam already isolates retrieval. | `docs/plans/multi-turn-chat-plan.md` |
| **S2** | SSO / per-user auth + per-project authorization | ADR-0009 currently says IP-allowlist only for MVP - **needs a new ADR to change**. project-agent uses Cognito + WAF. | *(stub TBD)* |
| **S3** | React/shadcn web UI (replaces the static console) | AI Elements on a Vite SPA + S3/CloudFront; feeds JSON `/query` (no streaming). Small new ADR (bundler + CloudFront). | `docs/plans/shadcn-query-console-plan.md` |
| **S4** | More connectors (SharePoint, Lucid, …) | Each is a `SourceConnector`-shaped ingestion adapter; ADR-0010 employee-readable gate applies. | *(stub TBD)* |
| **S5** | Image/diagram OCR inside Jira/Confluence content | Confluence BDA extraction already built (slice 2c); extend the pattern to Jira live content. | *(stub TBD)* |
| **S6** | Delivery-grade Jira answers (epic rollups, landing-zone forecast) | Live tier already fetches Jira status; this computes rollups over epics. | *(stub TBD)* |
| **S7** | Reranking | No reranker in eu-west-1 (ADR-0017 risk 2). Substitute = wide-retrieve + prompt reordering (roadmap R3). | `docs/14_rag_quality_roadmap.md` |
| **S8** | Multi-hop replacement | **Correction:** native query decomposition IS available on the managed KB (roadmap R2) - try it before a Strands loop. | `docs/14_rag_quality_roadmap.md` |

**Retrieval/answer-quality roadmap → `docs/14_rag_quality_roadmap.md`.** Research-backed, highest-ROI
first. The top 3 are small-effort + S3-Vectors-compatible and close real gaps: **R1** deterministic
pre-generation score gate + canonical refusal sentinel (fixes the measured non-deterministic refusal;
needs an ADR-0008 amendment), **R2** native query reformulation/decomposition, **R3** wide-retrieve +
prompt-side reordering. Then **R4** hierarchical chunking (before cutover - re-sync) and **R5** RAGAS
eval (calibrates R1, feeds Epic E). Hybrid search is the only high-value lever locked behind S3 Vectors.

---

## Decisions this board enacts

- **No monorepo migration.** project-agent is a pnpm workspace (`packages/*`); rag-system stays a
  single-package repo. Splitting buys nothing pre-deploy and violates "one slice, don't churn."
  Recorded as a decision in `docs/decision-log.md`.
- **Board + decision-log adopted; ADRs unchanged.** The 17 ADRs remain authoritative for
  hard-to-reverse choices; `docs/decision-log.md` is the lightweight numbered log for sub-ADR
  decisions and the CLAUDE.md amendments.
