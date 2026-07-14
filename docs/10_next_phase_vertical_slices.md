# Next-Phase Plan — Build The S3 Vectors Engine In Two Stacks (2026-07-14)

> **Status: active plan (ADR-0017).** Owner decision 2026-07-14: build Option 2 — the
> S3 Vectors retrieval engine — as the production target, in the ADR-0016 two-stack shape.
> The live Managed Knowledge Base keeps serving until the new engine passes the cutover
> spot check; then the old engine's constructs are deleted. Evaluation harness stays parked
> (still gates org-wide rollout per ADR-0002). This supersedes the 2026-07-13 draft of this
> file, which is preserved in git history.

## The goal, concretely

A colleague on the office network opens a web page, types a question, and gets a cited
answer from real company documents — served by the cheap engine you control end to end:
S3 Vectors index, Titan V2 embeddings, Haiku writing answers, everything plain CDK, split
into an ingestion stack and a serving stack.

## Milestones

| Milestone | Outcome | You can see it working when… |
|---|---|---|
| **M0 — Proofs before building** | The full AWS skeleton proven live, cheaply (see the expanded `[VERIFY]` register in `11_…`) | A throwaway S3 Vectors KB created, loaded, queried via `RetrieveAndGenerate` + Haiku, and destroyed in the dev account |
| **M1 — IngestionStack** | Corpus, exports, exact table, S3 Vectors KB + sync live in their own stack | An ingestion run indexes docs into the S3 Vectors KB and Step Functions shows it finishing |
| **M2 — RetrievalStack** | `/query` served by the new engine behind the same allowlist | A real question returns a cited Haiku answer, or an honest refusal |
| **M3 — Real documents** | Real office/VPN CIDRs + 1–2 approved GitLab repos indexed in **both** engines | A question about a real internal doc answers with working citations |
| **M4 — Cutover with a rollback** | Reversible endpoint switch; old stack dark for a soak period, then deleted | Clients on the new engine; flipping back is one config change; after stable soak, `RagStack` is gone and the bill drops |
| **M5 — Richer responses** | Response v2 (citations with dates, refusal status, context-usage %) | The JSON has everything a future UI needs |

## Vertical slices

One slice per session; green checkpoint (`npm run check` + Python tests) before commit;
`cdk diff` before any deploy; laptop deploys to dev only.

### M0 — Proofs before building (slice 0)

A throwaway spike, not production code, per the working agreement's verify-first rule
(ADR-0011). The full list is the `[VERIFY]` register in `11_s3_vectors_build_design.md`
(expanded after the codex review); the headline proofs, in the dev account:

1. **S3 Vectors KB full lifecycle via CDK** — vector bucket + index (`float32`, 1024,
   cosine) + classic `VECTOR` KB (`S3VectorsConfiguration` with ARNs) + S3 data source;
   first ingestion succeeds; `Retrieve` and `RetrieveAndGenerate` return cited chunks;
   update; destroy cleanly (vector bucket must be emptied first).
2. **The exact `eu.` Haiku inference profile ID** and a successful `RetrieveAndGenerate`
   call with it — record the ID in `01_architecture.md` (never typed from memory).
3. **The metadata sidecar fits the caps** — filterable 1 KB / 35 keys; long fields (URL,
   title) proven workable as non-filterable keys (max 10); trim the contract now if not.
4. **The request/response shapes** — in-call guardrail placement + `guardrailAction`
   behavior; `numberOfResults` accepted range; live citation shape
   (`retrievedReference.location` + actual metadata key names).
5. **The Step Functions↔Bedrock wiring** — SDK integration names, parameter casing,
   `ClientToken`, the `IngestionJobId` result path, terminal status strings, and
   `ConflictException` behavior.
6. **Least-privilege IAM** — record the exact `s3vectors:` actions the KB role needs
   (wildcard allowed in the spike only).
7. **Chunking options** at data-source creation — confirmed before the one-way door (D2).

*Done when:* all recorded with command output in `STEP0_CONSOLE_GATE.md`; spike code lives
in `spikes/` and is not imported by anything.

### M1 — IngestionStack (slices 1–2)

**Slice 1 — Stand up `IngestionStack` with the S3 Vectors KB.**
New stack owning: the corpus bucket, GitLab export Lambda + schedule + DLQ, a **new** GitLab
token secret (owner populates it manually; manual rotation, named owner), exact-lookup
table, S3 Vectors vector bucket + index, the classic KB (Titan V2) and its S3 data source.
Exports (trimmed): KB ID, data source ID, exact-table name/ARN, sync machine ARN — not the
buckets. **The export Lambda keeps calling `StartIngestionJob` until slice 2 lands**, so
indexing always has an owner (codex sequencing fix). The existing `RagStack` is left
untouched and running. Fitness tests updated: two-stack ownership rules, region pin on both
stacks, prod removal policies.
*Done when:* `cdk deploy IngestionStack` in dev indexes the sample corpus into the S3
Vectors KB and a console `Retrieve` returns cited chunks.

**Slice 2 — Step Functions sync (Standard).**
Replace fire-and-forget ingestion: the state machine runs export → `StartIngestionJob` →
poll to terminal state → alarm/DLQ on failure. (Standard, not Express — polling can exceed
Express's 5-minute cap; ADR-0016 amendment.)
*Done when:* a manual run and a scheduled run both show a complete, observable sync; a
forced failure alarms.

### M2 — RetrievalStack (slices 3–4)

**Slice 3 — Tier semantics, then the S3 Vectors retrieval adapter.**
First, lock the router/cost semantics (design D3, codex high finding): exact tier stays on
plain `Retrieve` (no generation — today's exact path discards generated answers, so paying
Haiku there is waste); every `RetrieveAndGenerate` goes through the cost guard. Then build
`src/adapters/bedrock/s3-vectors-retrieval.ts` behind `RetrievalPort`: `simple` ⇒
`Retrieve`, `agentic` ⇒ `RetrieveAndGenerate` with the proven Haiku profile; citations
location-first, normalized to the existing `Evidence` shape; larger top-k via
`numberOfResults` (default 12, env-configurable); errors mapped into the *existing*
`RetrievalError` union; guardrail interaction per design D5. Unit tests with fakes; no AWS
types leak into core.
*Done when:* `npm run check` green with the new adapter selectable in `compose.ts`, and the
cost-guard fitness proves the generating call cannot run unguarded.

**Slice 4 — Stand up `RetrievalStack`.**
New stack owning: `/query` REST API + IP allowlist, Query Lambda wired to the new adapter,
Guardrail + AnswerPolicy grounding (unchanged gate), cost guard (cap now counts
`RetrieveAndGenerate` calls), kill-switch + Budgets circuit breaker, audit log group with
explicit retention, stage throttling + reserved concurrency, and the **alarm set** (API
5xx/throttles, Lambda errors/duration, sync-failure alerts → an `ops-alerts` SNS topic).
Imports IngestionStack exports only. Deploy to dev; verify live: grounded cited answer,
honest refusal, 403 off-allowlist, 429 over-cap, 429 kill-switch, audit rows present.
*Done when:* the six live checks above pass against the new stacks.

### M3 — Real documents (slice 5)

**Slice 5 — Real documents + open the door.** Real office/VPN CIDRs via `allowedCidrs`;
1–2 employee-readable GitLab repos (source-owner OK per ADR-0010) via `gitlabProjects`;
token into the new secret; first real sync into **both** engines (the old stack still runs
its own nightly), so the cutover comparison happens on real content, not the sample corpus
(codex sequencing fix); spot-check answers on both.

### M4 — Cutover with a rollback (slice 6)

**Slice 6 — Snapshot, side-by-side, reversible switch, soak, then delete.**
Freeze the corpus and record the snapshot manifest (object SHAs, commit IDs, ingestion job
IDs — both engines provably indexed identical content). Run the ~30 real questions through
both `/query`s; owner judges answers, citations, refusals; written go/no-go. On go: flip
the client endpoint config (env var / SSM parameter — one-step reversible; **rollback =
flip back**); leave `RagStack` deployed but dark for a ~2-week soak with alarms watched;
after stable soak, run the deletion dry-run on dev copies first, then `cdk destroy
RagStack` and delete `ManagedKbConstruct`, the custom-resource Lambda, and the old adapter
paths; update ADR-0017 status + docs. On no-go at any step: stop; failing questions go to
the owner (likely reopens ADR-0017 risk 3).
*Done when:* one engine remains, users are on it, and it was reversible the whole way.

### M5 — Richer responses (slice 7)

**Slice 7 — Richer `/query` response.** Citations with title, link, modified date;
refused/degraded status; trace ID; lane; latency; context-usage percentage (how much of the
retrieved material the answer cited). Fitness test pins the shape.

### After that (ordered backlog, not gating)

- **shadcn/ui web page** (moved here from the build design per the codex review — design it
  after the engine is proven). Dark-mode static app behind the **same allowlist**, calling
  only `/query`: question box, citation chips + cards with freshness badges, designed
  refusal state, context-usage meter, details drawer. Binding constraint recorded now:
  CloudFront can't sit behind the REST resource policy, so the UI slice must pick a
  compliant serving path (static route on the API, or an internal host).
- **Freshness priority** — numeric `modified_at` metadata filters + deprecation suppression
  (fits inside the metadata cap budget from slice 0).
- **Chunk metadata in the model's context** — titles/dates in the prompt so answers say
  where and when facts come from.
- **Jira live tier wiring** (adapter built, unwired — ticket #13).
- **Multi-hop fallback decision** — if cutover showed hard questions degrading: custom loop
  (Strands, pre-sanctioned) vs restoring a managed agentic lane. Needs a new ADR either way.
- **Evaluation harness + LLM judge** — parked; still required before org-wide rollout
  (ADR-0002). Check Bedrock's built-in RAG evaluation availability in eu-west-1 first.
- Confluence (#12), multimodal via standalone Bedrock Data Automation, SSO/per-user auth,
  observability dashboards.

## Owner considerations, mapped

| Consideration | Where it landed |
|---|---|
| Separate stacks | M1 + M2 (the build vehicle itself) |
| Increase top-k | Slice 3 — `numberOfResults` is real on the classic KB path |
| Step Functions | Slice 2 |
| Prioritising up-to-date information | Backlog (metadata budget reserved in slice 0) |
| Chunk metadata in LLM context | Backlog |
| Show percentage of context | Slice 7 (field) + backlog UI (meter) |
| shadcn UI | Backlog, first item — after the engine is proven (codex review) |
| Response evaluation by another model | Parked — gates org-wide rollout only |
| Agentic RAG / LangGraph | Lost with the managed engine (accepted, ADR-0017 risk 3); Strands is the sanctioned route if multi-hop returns; LangChain/LangGraph stay excluded (ADR-0014) |
