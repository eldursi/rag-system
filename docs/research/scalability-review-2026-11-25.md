# Scalability and stack review: consolidated suggestions (2026-11-25)

- **Type:** open suggestions only. This page changes no code. Rows that are built or settled are removed; the decision log holds their outcome.
- **Last checked:** 2026-11-26. Status values:
    - CONFIRMED: the code or config shows it.
    - UNVERIFIED: it needs a live run, a browser check or an owner fact.
    - Priority: P0 = now; P1 = before the deployer hand-off; P2 = later.
    - Effort: S = under 1 day; M = 1 to 3 days; L = 1 week or more.
- **Pictures of the limits:** [question path limits](../system/non-functional-requirements.md#question-path-limits) and
  [sync path at company size](../system/non-functional-requirements.md#sync-path-at-company-size).

## What bites first

| Area | First limit | Open rows |
|---|---|---|
| Ingestion | The dev sync fails on a GitLab 401, not a timeout. The batch weights are guesses. | ING-13, ING-3, ING-4 |
| Knowledge base and generation | The daily cap bites first (125 a day since D-147). No load test exists. | KB-2 |
| UI | No retry, no proxy-secret rotation, no `Retry-After` handling. | UI-3, UI-5 |

## 1 Ingestion

Dev runs ExportAll and IngestAll since 2026-11-25 (D-133). The last dev failure was not a timeout.

- **Last known dev failure (CONFIRMED, owner's OpsAlerts email).** The sync at 2026-11-24T15:00:00Z failed with
  `SourceUnavailable`: "cannot list any allowlisted scope: {'meridian/handbook': 'HTTP Error 401: Unauthorized'}".
  This is a token rejection. The fail-closed path worked as designed.

| ID | Suggestion | Why | Priority | Effort | Evidence | Status |
|---|---|---|---|---|---|---|
| ING-13 | Rotate or replace the dev GitLab token. Then confirm it can list `meridian/handbook`. | The 2026-11-24 15:00 UTC dev sync failed with HTTP 401 on `meridian/handbook`. No GitLab sync can succeed until this is fixed. | P0 | S | Owner's OpsAlerts email, 2026-11-24T15:00:00Z (`SourceUnavailable`) | CONFIRMED (live 2026-11-25): 17 of 17 sync executions, 2026-11-18 to 2026-11-25T03:00Z, failed on `meridian/handbook` HTTP 401; secret `GitlabTokenE4430C99-8cHJTQd7LPDa` `LastChangedDate` 2026-11-18T13:39:49Z |
| ING-3 | Lower the guessed-weight risk now: lower `batchBudgetSeconds` or raise `newScopeCalls` in the contract. | The weights are guesses. 5 Confluence spaces of 1,000 pages need about 16.8 min, over the 900 s Lambda limit (T1). | P0 | S (1 number; both sides read it, D-131) | `contracts/sync-protocol.contract.json:23-26` | CONFIRMED (arithmetic); real sizes UNVERIFIED |
| ING-4 | Deploy HEAD to dev (the 69e deploy), so ExportAll and IngestAll replace the old `SyncWorkflow`. After ING-13, run 1 real-size sync. Read `RAG_INGEST_SCOPE_DONE` and `REPORT Duration` log lines. | At review, dev was stale: it fired `SyncWorkflowSyncSchedule` and `run_sync`, which HEAD deleted (D-135). A real run is the only way to move T1, T4, T5, T7 and T8 to CONFIRMED. Needs `aws login` first (X-3). | P0 | M | OpsAlerts email, 2026-11-24 (old rule and `run_sync` in the trace); D-133 ("built, not deployed"); `docs/archive/live-proof-2026-11-18.md` | **PARTLY DONE:** HEAD in dev; no real-size sync yet. Dev stale CONFIRMED (live 2026-11-25): `SyncWorkflowSyncMachine785C2C24` and 2 ENABLED `SyncSchedule` rules; HEAD `fc1f4bf` deployed 2026-11-25, ExportAll and IngestAll now exist; timing rows UNVERIFIED (no sync run, token 401) |
| ING-5 | Pass the allowlisted path prefixes to GitLab `repository/tree` (`path=`), so the walk lists only the docs folders. | The recursive tree walk is paid on every call and is not in the weights. Above about 120,000 entries, listing alone passes 900 s (T4). | P1 | S | `ingestion/common/engine.py:494-497` (list all scopes first); `ingestion/gitlab_export/gitlab_client.py:40,145-160` | CONFIRMED (limit); repo sizes UNVERIFIED |
| ING-6 | Set the pacer rate from the real GitLab plan. Read `RateLimit-Remaining` headers and slow down only when needed. | 80 calls/min is self-set. GitLab.com allows 2,000/min per user on paid plans (G6). Retry waits also eat the 900 s (T5). | P1 | S (after the owner states the plan) | `contracts/sync-protocol.contract.json:25`; `ingestion/common/retry.py:29`; `ingestion/common/http.py:17` | CONFIRMED (code); plan UNVERIFIED |
| ING-7 | Store the measured calls per scope in the Sync State. Let `plan_batches` use them. Give a first-seen scope its own batch. | Batches come from guesses, not measurement (T1, G3). | P1 | M | `ingestion/common/protocol.py:48-65` | CONFIRMED (code) |
| ING-8 | GitLab change discovery: 1 `GET /groups/:id/projects?last_activity_after=...` per group, then `head`/`compare` only for returned projects. Keep a weekly full pass. | Steady state grows with corpus size: 3,000 projects = 9,000 calls (1.9 h) a run; 30,000 projects = 18.8 h, longer than the 12 h gap. | P2 | L | Ingestion report section 3; https://docs.gitlab.com/api/projects/ | CONFIRMED (arithmetic); corpus size UNVERIFIED |
| ING-9 | Write the plan as JSONL to S3. Run a Distributed Map over it with `ItemReader`, `ItemBatcher` and `ToleratedFailurePercentage`. | Near 30,000 projects the `acquire` result (about 1.4 MB) passes the 256 KiB state limit (`States.DataLimitExceeded`, terminal). | P2 | L (ADR; fitness tests change) | `infra/constructs/sync-steps.ts:164` (`itemsPath: '$.lock.batches'`); https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html | CONFIRMED (design); size UNVERIFIED |
| ING-10 | Split a large Confluence space into several work items by page-id range. | 1 space of 3,000 pages is 1 batch at weight 450, but needs about 3,000 calls. It times out and blocks its source (T1, T3). | P2 | M | `contracts/sync-protocol.contract.json:26` | CONFIRMED (arithmetic); space sizes UNVERIFIED |
| ING-11 | Measure the Sync State object size at real scale before you split it. | The whole state is 1 JSON object rewritten every 200 documents; at 30,000 documents it may be about 9 MB (T8). | P2 | S (measure) | `ingestion/common/engine.py:649-654` | UNVERIFIED (entry size assumed) |
| ING-12 | Tune the exporter memory (512 MB) with Lambda Power Tuning after ING-4. | Never tuned (G9, earlier finding L5). | P2 | S | `infra/constructs/python-export-lambda.ts:56` | CONFIRMED (value); effect UNVERIFIED |

Not recommended now: `IngestKnowledgeBaseDocuments` as a second write path (G8), and durable functions. Each step keeps the
15 min Lambda limit, so durable functions do not fix per-call size.

## 2 Knowledge base and generation

**Latency disagreement.** Nobody measured latency, so the 2 reports differ. KB-2 settles both.

| Report | Latency per answer | Basis | Capacity |
|---|---|---|---|
| KB | 6 to 10 s | Per-stage estimates | 2 to 3.3 questions/s |
| UI | 10 to 25 s | The 25 s Lambda timeout as upper bound | 0.8 to 2 questions/s |

| ID | Suggestion | Why | Priority | Effort | Evidence | Status |
|---|---|---|---|---|---|---|
| KB-2 | Run 1 dev load test before the cap goes up, through the Backstage backend. Load: 5, 10 and 20 questions/s for 5 min each. Record p50/p95 per stage, throttles and `TransactionConflict`. Then read the applied quotas with Service Quotas. | Every quota and latency number here is a published default or an estimate. The account is shared with another project (D-21). Also merges the UI report's load-test item. | P1 | M | No load test recorded (earlier genai-lens finding 8) | Quotas read (live 2026-11-25): Haiku 4.5 cross-region 5,000,000 TPM and 10,000 RPM; load test UNVERIFIED |
| KB-7 | Run the grounding check and the answerability judge in parallel. Keep the same decision rule. | Saves about 0.3 to 0.6 s per answer. `AnswerPolicy.finalise` stays the only gate (rule 5). | P2 | S | `src/modules/answering/answer-policy.ts:73`, `:90` | CONFIRMED (sequence); saving UNVERIFIED |
| KB-9 | Raise reserved concurrency (for example 50) and request higher Haiku 4.5 TPM and grounding quotas. Do it only after KB-1, KB-3, KB-4 and KB-2. | Linear gain up to the fixed `RetrieveAndGenerate` limit of 20/s per Region. | P2 | S (config + quota requests) | `infra/constructs/query-api-construct.ts:93` | Applied quotas CONFIRMED (live 2026-11-25): Lambda account concurrency 400; Haiku 4.5 cross-region 5,000,000 TPM; RetrieveAndGenerate 20/s |
| KB-10 | Streaming of progress events (`retrieving`, `checking`), with the answer sent only after `AnswerPolicy` passes. Do not stream raw tokens. Also answers UI-4. | The user sees nothing for the whole answer time. Streaming also removes the 29 s ceiling. | P2 | L | REST API `BUFFERED` default; https://docs.aws.amazon.com/apigateway/latest/developerguide/response-transfer-mode.html | CONFIRMED (no streaming) |
| KB-11 | Past about 15 questions/s: use `GENERATION_PATH=converse`, or an answer cache keyed on normalised text and index watermark. | `RetrieveAndGenerate` is 20/s per Region and cannot be raised. The Converse path loses sessions (D-120). | P2 | L (ADR) | https://docs.aws.amazon.com/general/latest/gr/bedrock.html | CONFIRMED (live 2026-11-25): L-AFA1CDAB = 20/s, not adjustable |

Not a suggestion, a fact: the daily cap bites first.

- At review time it was 10 (ADR-0007).
- Since D-147 (2026-11-25), production is 125 (`deployment/production.json:9`), for about 25 expected daily users.

## 3 UI: scalability

| ID | Suggestion | Why | Priority | Effort | Evidence | Status |
|---|---|---|---|---|---|---|
| UI-3 | Retry once on 429/503 with 0 to 2 s jitter. Retry only when `Retry-After` is under 5 s and the cause is not `cost/*`. Do not retry timeouts. | No retry exists, and `Retry-After` is ignored. A safe retry needs the API to honour `x-idempotency-key`. | P2 | S to M | `frontend/packages/backstage-plugin-rag-backend/src/router.ts:68-69` | UNVERIFIED (idempotency in `src/`) |
| UI-4 | Cut p95 latency first. Choose async polling or streaming (KB-10) only if p95 passes 15 s. | The user sees a static "Thinking..." for the whole wait. | P2 | S now; L later | `frontend/packages/rag-chat-ui/src/RagChat.tsx:160` | CONFIRMED (code); p95 UNVERIFIED |
| UI-5 | Let the API accept 2 proxy secrets (current and previous) during rotation. Document the order: API first, then Backstage. | The backend reads `rag.proxySecret` once at start, so a rotation breaks every request until both sides change. | P1 | M | `frontend/packages/backstage-plugin-rag-backend/src/router.ts:57` | CONFIRMED (code) |
| UI-6 | Hash `x-rag-user` with HMAC (key = proxy secret or a salt in config), not plain SHA-256. | A directory list lets anyone recompute the hash, and in `secret-header` mode it binds sessions (D-93, D-122). The change resets session binding once. | P1 | S | `frontend/packages/backstage-plugin-rag-backend/src/router.ts:66` | CONFIRMED (code) |
| UI-7 | Cap forwarded header length (for example 128) and require UUID-like values. Cap the router body at about 8 KB. | Defence in depth; the API already validates. | P2 | S | `frontend/packages/backstage-plugin-rag-backend/src/router.ts:68-70` | CONFIRMED (code) |
| UI-8 | Set the backend deadline to 31 s and the browser deadline to 33 s. | Both are 35 s today, so the typed 504 can lose the race to a client timeout. | P2 | S | `frontend/packages/backstage-plugin-rag-backend/src/router.ts:26`; `frontend/packages/rag-chat-core/src/errors.ts:18` | CONFIRMED (code) |
| UI-9 | Give the feedback call a 10 s deadline. | A hung feedback call holds a backend socket for 35 s. | P2 | S | `frontend/packages/rag-chat-core/src/react.ts:187-193` | CONFIRMED (code) |
| UI-10 | Add `maxLength` and a counter to the question box. | The API caps the body at 4,000 characters; a long paste fails after a round trip. | P2 | S | `frontend/packages/rag-chat-ui/src/RagChat.tsx:127-136` | CONFIRMED (code) |
| UI-11 | Accessibility: move `role="alert"` out of the `aria-live` region; add `prefers-reduced-motion`; focus the new answer; run axe for contrast. | Some screen readers announce errors twice. Contrast is not tested. | P2 | S | `frontend/packages/rag-chat-ui/src/RagChat.tsx:32`, `:155` | CONFIRMED (code); contrast UNVERIFIED |
| UI-12 | Say in the docs that the standalone harness cannot work in `secret-header` mode. | It holds no secret by design (D-51). | P2 | S | `frontend/apps/standalone/src/App.tsx:7` | CONFIRMED (code) |

## 3b UI: documentation and tech stack

| ID | Suggestion | Why | Priority | Effort | Evidence | Status |
|---|---|---|---|---|---|---|
| FE-4 | Owner decision: will the company Backstage host move to the new frontend system? If yes, add an `alpha` entry with `createFrontendPlugin` and `PageBlueprint`. If no, FE-1 is enough. | The new frontend system is stable and recommended. Today nothing breaks. | P1 (decision) | S (doc) or M (migrate) | `frontend/packages/backstage-plugin-rag/src/plugin.ts:3-19`; https://backstage.io/docs/frontend-system/ | CONFIRMED (code) |
| FE-5 | Document the standalone dev server: the command, the `VITE_RAG_API_BASE_URL` default, and the build order. | The README documents only a production build. | P2 | S | `frontend/apps/standalone/src/App.tsx:7` | CONFIRMED |
| FE-6 | Add a short README to `rag-chat-core`, `rag-chat-ui`, `backstage-plugin-rag-backend` and optionally `apps/standalone`. | A host that copies only the backend plugin gets no docs beside the code. | P2 | S | `frontend/packages/backstage-plugin-rag-backend/src/config.d.ts:1-28` | CONFIRMED |
| FE-7 | Mark each point in `docs/backstage-chat-ui-design.md` as built, open or dropped, or move it to a dated record. | It still says "Status: design" with 8 open points; a reader cannot tell what shipped. | P2 | S | `docs/backstage-chat-ui-design.md:3` | UNVERIFIED (which items shipped) |
| FE-8 | Upgrade Vitest 2 to 5 one major at a time. Align jsdom 25 and 30. | 3 majors behind, and it pulls a second Vite tree. | P2 | S | `frontend/package.json:24`; `frontend/packages/backstage-plugin-rag/vitest.config.ts:23,31` | CONFIRMED |
| FE-9 | Narrow the plugin React peer to `^18`. Test React 19 once or drop `^19` from the chat-core and chat-ui peers. | Backstage dropped React 17; React 19 is declared but never tested. | P2 | S | `frontend/packages/backstage-plugin-rag/package.json:43-47` | CONFIRMED |
| FE-10 | Replace MUI v4 `Fab`/`Drawer` with plain or Backstage UI components, after FE-4. | MUI v4 is end of life and is the reason for the isolated pnpm root. | P2 | M | `frontend/packages/backstage-plugin-rag/src/components/RagChatWidget/RagChatWidget.tsx:5` | CONFIRMED |
| FE-11 | Bump standalone Vite to `^8.3`. | 8.1 gets only security fixes. | P2 | S | `frontend/apps/standalone/package.json:23` | CONFIRMED |
| FE-12 | Keep the vendoring script until the API is stable; then publish the shared packages or bundle the plugin. | String replacement misses new import forms; the portability check is the safety net. | P2 | S | `frontend/scripts/vendor-shared.mjs:63-88` | CONFIRMED |
| FE-13 | Small items: `@packageDocumentation` headers, `tseslint` recommended rules, `backstage.pluginId` [VERIFY], `noImplicitOverride`, a portable `cp`. | Low risk and low cost; all optional. | P2 | S | `frontend/eslint.config.mjs:30-41`; `frontend/tsconfig.base.json:9-10` | CONFIRMED (code); `pluginId` need UNVERIFIED |

## 4 Cross-cutting

| ID | Suggestion | Why | Priority | Effort | Evidence | Status |
|---|---|---|---|---|---|---|
| X-2 | Delete the iCloud duplicate files ("* 2.*", "* 3.*"). Compare each with its original first; keep the newer content. Then add a local check that fails on new ones, in `./scripts/doctor.sh` and at the start of `pnpm run check`. | 456 such files exist (outside `.git`, `node_modules`, `cdk.out`, `site`): 198 in `presentation`, 95 in `ingestion`. `.gitignore` hides them, so a CI test cannot see them. `ASSET_EXCLUDE` does not exclude them, so a `* 2.py` can enter the exporter zip. | P0 | S | `.gitignore:30`; `mkdocs.yml` `exclude_docs`; `infra/constructs/python-export-lambda.ts:34` | CONFIRMED (find count, 2026-11-25); 223 at 21:30 UTC (same `find` exclusions). Owner, 2026-11-25: do not delete now |

## Do first

1. **ING-13 and ING-4:** fix the dev GitLab token (401), then run 1 real-size sync. The sync turns most UNVERIFIED rows into facts.
2. **ING-3:** lower the guessed batch weights in the contract until ING-7 measures them.
3. **KB-2:** run 1 dev load test before the cap goes up.

None of these crosses a one-way door.

**One-way doors** (root `AGENTS.md`, "One-way doors"). Keep these out of any scaling change:

- KB chunking settings. A change replaces the data source and must change the `-sem` name suffix (ADR-0021, D-128).
- The vector index dimension, metric and `nonFilterableMetadataKeys`. A change replaces the index; the fixed KB name then fails with a 409 (D-22).
  So do not change the embedding model or dimension to save cost or latency.
- The metadata budget: 1 KB and 35 keys per vector under a Bedrock KB (D-25, D-44).
- A custom generation prompt must keep `$search_results$` and `$output_format_instructions$`.

Near-one-way: ING-7 changes the Sync State format. An older format fails closed (D-127), so it needs a one-time migration.
Webhooks (a later option after ING-8) add a public endpoint; that is a security decision.

## Questions for the owner

1. Which GitLab plan does the company use? It sets the real rate limit (ING-6).
2. What are the largest GitLab repository (file count) and the largest Confluence space (page count)? They set ING-5 and ING-10.
3. What is the peak number of questions per minute? It sets KB-9.
4. Will the company Backstage host move to the new frontend system, and which Backstage release does it run (FE-4)?
5. May the builder delete all iCloud duplicates after a content check (X-2)? Owner, 2026-11-25: not now.
