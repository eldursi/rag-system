> **Archived 2026-11-18.** Historical record; it describes the system as it was on 2026-07-14. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Build Plan - S3 Vectors Engine, Production-First (2026-07-14, ADR-0017)

> **Status: active plan.** Owner directions locked 2026-07-14: (1) **no throwaway code** -
> every slice produces production code that ships; AWS unknowns are verified during the first
> dev deploy of the real construct that needs them, with evidence recorded in
> `STEP0_CONSOLE_GATE.md`; (2) **functional requirements first** - a colleague asking a real
> question and getting a cited answer beats every non-functional concern; (3) evaluation,
> reranking, and orchestration polish come **after** the system works. Engineering detail per
> part lives in `11_s3_vectors_build_design.md` (Codex-reviewed; its D1–D6 decisions stand).

## The goal, concretely

A colleague on the office network opens `/query` (later a web page), asks a question, and
gets a cited answer from real company documents - served by the S3 Vectors engine
(classic `VECTOR` Knowledge Base on S3 Vectors, Titan V2 embeddings, `RetrieveAndGenerate`
with an `eu.` Haiku model), owned end to end in two CDK stacks.

## Functional path (build in this order)

### Slice 1 - IngestionStack: documents become a searchable index

Production stack, first try, no spike. Owns: corpus bucket; S3 Vectors vector bucket +
index (`float32`, 1024 dims, cosine); the Knowledge Base (`S3_VECTORS` storage, wired by
ARNs); its S3 data source (chunking: fixed 512 tokens / 20% overlap - confirm the option
set in-console **before** creation, it cannot be changed after); KB service role (start
permissive on first dev deploy, tighten to the recorded least-privilege actions **before
the slice's commit**); exact-lookup table; GitLab token secret; the existing export Lambda
+ schedule + DLQ (it keeps calling `StartIngestionJob` - sync orchestration stays simple
until the hardening phase). Exports: KB ID, data source ID, exact-table name/ARN.

The first dev deploy *is* the verification: KB lifecycle, index parameters, chunking
options, metadata caps (**1 KB total / 35 keys per vector** via Bedrock KB - D-25 amendment 2026-09-24), long URL/title fields as non-filterable,
max 10), IAM actions - each recorded in `STEP0_CONSOLE_GATE.md` as it is proven. Anything
that fails gets fixed in the production construct, not in a scratch script.

*Done when:* deploy in dev indexes the sample corpus into the S3 Vectors KB and a console
`Retrieve` returns cited chunks; evidence recorded; fitness tests green (region pin,
two-stack ownership, prod RETAIN policies).

### Slice 2 - Adapter + RetrievalStack: questions become cited answers

First lock the tier semantics (design D3): exact-identifier tier uses plain `Retrieve`
(no generation - paying Haiku there is waste); everything else uses `RetrieveAndGenerate`
**behind the cost guard**. Then, production code:

- `src/adapters/bedrock/s3-vectors-retrieval.ts` behind `RetrievalPort`: `simple` ⇒
  `Retrieve`, `agentic` ⇒ `RetrieveAndGenerate` with the `eu.` Haiku inference-profile ARN
  (read the exact ID from the console/API during this slice - never typed from memory);
  `numberOfResults` default 12, env-configurable; citations location-first with sidecar
  metadata as fallback; errors mapped into the existing `RetrievalError` union; guardrail
  interaction per design D5.
- `RetrievalStack`: `/query` REST API + IP allowlist, Query Lambda on the new adapter,
  Guardrail + AnswerPolicy (unchanged refusal gate), cost guard + kill-switch + circuit
  breaker, audit log group. Imports IngestionStack exports only.

*Done when:* the six live checks pass in dev - grounded cited answer; honest refusal
(`refused:true`); 403 off-allowlist; 429 over-cap; 429 kill-switch; audit rows written.

### Slice 2b - Confluence multimodal capture (BUILT 2026-07-14) + 2c - image understanding

Owner direction: this is a multimodal RAG, and both engines stay deployed for a side-by-side
test - the owner deletes the loser after testing.

**2b (built):** custom Confluence-to-S3 exporter (`ingestion/confluence_export/`) - pages
(storage-format XHTML → deterministic clean text with `[image: …]` markers), image/PDF
attachments captured raw, SHA/version-gated idempotent writes, tombstones, fail-closed
listing, unconditional KB sync trigger. Wired into **both** engines (RagStack and
IngestionStack each run the exporter against their own bucket/KB) so the comparison sees
identical Confluence content; both data sources now index `gitlab/` + `confluence/`.
Attachments land under `confluence-attachments/` - deliberately NOT indexed (raw binaries
aren't retrievable text). Config: `confluenceSpaces` + `confluenceBaseUrl` context; secret
JSON `{"email","token"}` per stack. Closed by default (no spaces = schedule off).

**2c (BUILT 2026-07-14):** image understanding - standalone **Bedrock Data Automation** job
(`ingestion/attachment_extract/`) converts captured images/diagrams/PDFs into text written
into the indexed `confluence/` prefix, attributed to the source page (citation lands on the
page holding the image). Version-gated so a paid BDA call never repeats for unchanged
content; bounded per nightly run (default 20, manifest carries progress); per-attachment
fail-soft with natural retry; tombstones extracted text when the source attachment goes;
manifest corruption fails closed. Wired into **both** engines; nightly 04:00 (after the
Confluence export); schedule OFF and Lambda fails fast until a real `bdaProfileArn` context
value is supplied (never invented). BDA request/response/IAM shapes remain `[VERIFY]` at the
first live run - the output parser is deliberately tolerant, and the KB's built-in BDA
parser (us-west-2 preview) is not used.

### Slice 3 - Real documents, real access

Real office/VPN CIDRs (`allowedCidrs`); 1–2 employee-readable GitLab repos with the
source owner's OK (ADR-0010) via `gitlabProjects`; token into the secret; first real sync
into **both** engines (the old stack still runs its nightly); spot-check answers on both.

*Done when:* a real question about a real internal doc returns a working cited answer
from a normal office machine.

### Slice 4 - Cutover: one engine, reversibly

Freeze the corpus; record the snapshot manifest (object SHAs, commit IDs, ingestion job
IDs - both engines provably indexed identical content). Run the ~30 real questions through
both `/query`s; owner judges answers, citations, refusals; written go/no-go. On go: flip
the client endpoint configuration (one-step reversible - **rollback = flip back**);
`RagStack` stays deployed but dark for a ~2-week soak; after stable soak, deletion
dry-run on dev copies first, then destroy `RagStack` and delete `ManagedKbConstruct`, the
custom-resource Lambda, and the old adapter paths; update ADR-0017 status + docs. On
no-go: stop, failing questions to the owner (likely reopens ADR-0017 risk 3, multi-hop).

*Done when:* users are on the S3 Vectors engine and the old engine is gone.

**The system is functionally complete here.** Everything below improves it.

## Hardening and quality (after it works, in this order)

> **Status (2026-07-16): items 1–3, 5, 6, 7 BUILT and committed on
> `feat/pre-gate-implementation` (each green through `npm run check` + Python tests, each
> Codex-reviewed with findings fixed). Item 4 built as a framework-free static console (not
> shadcn - see below). Item 8 (first-bill reconciliation) still pending a real deploy + bill.**
> These are local, code-and-synth-verified; they still await the slice-1 first dev deploy that
> stands up the S3 Vectors engine end to end.

1. **Step Functions sync (design Part 2). - BUILT (`aa13a32`).** Standard state machine owns
   ingestion: job-ID handoff, per-source lease for writer exclusion (D-28; the ClientToken is
   per-execution and never provided it), poll-to-terminal, `ops-alerts` SNS on
   failure. Replaces the Lambda's fire-and-forget `StartIngestionJob`.
2. **Alarms + retention sweep (design Part 4 list). - BUILT (`ca40b1c`).** `opsAlarm` +
   `opsLogGroup` helpers; API 5xx, Lambda errors/throttles/p95 duration, DLQ-visible, sync
   ExecutionsFailed → shared `OpsAlerts` SNS topic; explicit LogGroup retention everywhere
   (never `logRetention`, which would spawn a custom-resource Lambda). Legacy `RagStack` left
   alarm-free to preserve its wiring fitness assertion.
3. **Response v2. - BUILT (`02132df`).** Every `/query` response (answer or error) carries
   `lane`, `latencyMs`, `traceId`; answers add `degraded` + `contextUsagePercent`; citations
   carry title/link and (slice 6) modified-date. Fitness test pins the shape.
4. **Web page. - BUILT as a static console (`02132df`), NOT shadcn.** A framework-free dark
   `/query` console (`infra/ui/`) served by a stdlib Lambda at `GET /` behind the same
   allowlist: citation cards, freshness badge (slice 6), refusal state, context-usage figure.
   The shadcn/React build is deferred - the static console covers the functional need without a
   bundler/CloudFront serving decision.
5. **Freshness priority. - BUILT (`881fb7a`).** Numeric `modified_at` sidecar metadata +
   `deprecated` suppression filter on `Retrieve`/`RetrieveAndGenerate` (env-toggleable,
   `[VERIFY]` filter shape at first deploy); sidecar_sha tracked independently so a
   deprecation-by-label refreshes metadata without re-embedding the body (Codex fix).
6. **Chunk metadata in the model's context. - BUILT (`8d8fc48`).** `modified_at` flows into
   passages/citations; the generation prompt template surfaces title/date so answers say where
   and when facts come from (`GENERATION_PROMPT_TEMPLATE` env: default/off/validated-custom).
7. **Jira live tier wiring. - BUILT (`bad865f`).** Exact tier enriches jira-key queries with
   CURRENT Jira status, fetched live and merged FAIL-SOFT (Jira outage → doc-only answer,
   `liveDegraded` recorded in the audit log); live status leads the answer text. WIRED but OFF
   until `JIRA_BASE_URL`/`JIRA_EMAIL`/`JIRA_API_TOKEN` are configured (`NoopLiveData` otherwise).
8. **First-bill cost reconciliation** against design Part 7 (ADR-0006 discipline). **Pending** a
   real deploy + bill.

> **Note (owner constraint, 2026-07-16): GitLab ingestion consumes only `.md` file changes** -
> do not broaden the GitLab source beyond Markdown.

## Parked (explicitly, per owner direction)

- **Evaluation harness + LLM judge** - not now; still gates *org-wide* rollout per
  ADR-0002 (the pilot runs on the cutover spot check and manual checks).
- **Reranking** - no reranker exists in eu-west-1 anyway (ADR-0017 risk 2); revisit only
  if answer quality demands it, via larger top-k + prompt-side ordering first.
- **Multi-hop replacement** (Strands custom loop or a managed agentic lane) - only if the
  cutover check shows hard questions degrading; needs a new ADR.
- SSO/per-user auth, observability dashboards, multi-account CI/CD.
  *(Confluence capture (#12) and standalone-BDA multimodal extraction are NO LONGER parked - both
  are BUILT (slices 2b/2c above) and wired into both engines; what remains open for Confluence is
  exercising selected spaces/auth/attachments live, and for BDA the first live run with a real
  `bdaProfileArn`.)*

## Owner considerations, mapped

| Consideration | Where it landed |
|---|---|
| No throwaway code | Every slice is production code; verification happens in the real constructs' first dev deploy |
| Functional before non-functional | Slices 1–4 = working system; hardening list runs after |
| Separate stacks | Slices 1–2 |
| Increase top-k | Slice 2 (`numberOfResults`, env-configurable) |
| Step Functions | Hardening item 1 (after cutover) |
| Prioritising up-to-date information | Hardening item 5 |
| Chunk metadata in LLM context | Hardening item 6 |
| Show percentage of context | Hardening items 3–4 |
| shadcn UI | Hardening item 4 |
| Response evaluation by another model | Parked (gates org-wide rollout only) |
| Reranking | Parked (unavailable in-region; top-k + prompt ordering first) |
| LangGraph | Excluded (ADR-0014); Strands is the sanctioned route if multi-hop returns |
