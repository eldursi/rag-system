# Scalability and stack review: consolidated suggestions (2026-11-25)

- **Type:** review only. This page suggests changes. It changes no code.
- **Sources:** 5 review reports and the chief-of-staff notes of 2026-11-25. The reports are local working files
  in `.claude/reports/`. Git excludes that folder, so the links below work only on the reviewer's machine.
    - `.claude/reports/scalability-review-2026-11-25-ingestion.md`
    - `.claude/reports/scalability-review-2026-11-25-kb-generation.md`
    - `.claude/reports/scalability-review-2026-11-25-ui.md`
    - `.claude/reports/frontend-docs-and-stack-review-2026-11-25.md`
    - `.claude/reports/slide-review-2026-11-25.md`
- **Pictures of the limits:** [question path limits](../system/non-functional-requirements.md#question-path-limits) and
  [sync path at company size](../system/non-functional-requirements.md#sync-path-at-company-size).

## Updates

| Date | Read at | What changed |
|---|---|---|
| 2026-11-25 | `424c97e` on `feat/scale-and-context`, plus uncommitted `docs/system/system-map.md` changes | The review. The AWS session had expired (`aws sts get-caller-identity`: "Your session has expired"). So no row came from an AWS read. The only live record was the owner's OpsAlerts email of 2026-11-24. |
| 2026-11-25 | Dev account (live) | Rows marked "(live 2026-11-25)" come from this read. No timeout occurred in dev in 14 days. Every sync failed on the GitLab 401. |
| 2026-11-25 | `fc1f4bf` | HEAD deployed to dev. ExportAll and IngestAll now exist in dev. |
| 2026-11-25, 21:30 UTC | `d89fb5d` | KB-1 needs no change. The production daily cap is 125, not 10 (D-147). Questions 4, 5 and 6 are answered (D-147, D-138, D-137). X-2 counts 223 duplicate files. |
| 2026-11-26 | `42431af` | Rows marked done with the decision that closed them. Evidence lines moved to the current code. |

**Status values.**

- CONFIRMED: the code or config at the "read at" commit shows it.
- UNVERIFIED: it needs a live run, a browser check or an owner fact.
- **DONE** / **PARTLY DONE**: built or settled; the decision id follows.
- Priority: P0 = now; P1 = before the deployer hand-off; P2 = later.
- Effort: S = under 1 day; M = 1 to 3 days; L = 1 week or more.

## Status at a glance

| Area | Done | Partly done | Open |
|---|---|---|---|
| 1 Ingestion | ING-1, ING-2 (D-136) | ING-4 (HEAD in dev; no real-size sync yet) | ING-3, ING-5 to ING-13 |
| 2 Knowledge base and generation | KB-1 (no change, D-157); KB-3 (D-139, D-141); KB-4 (D-156); KB-5, KB-6 (D-138); KB-8 (D-137) | none | KB-2, KB-7, KB-9, KB-10, KB-11 |
| 3 UI: scalability | UI-1 (D-143; router rewrite not built); UI-2 (D-139, D-141) | none | UI-3 to UI-12 |
| 3b UI: docs and stack | FE-1, FE-2, FE-3 (D-157) | none | FE-4 to FE-13 |
| 4 Slides | SL-1 to SL-8, SL-10 (deck text); SL-6 superseded by a newer count | none | SL-9 |
| 5 Cross-cutting | X-1 (fixed 2026-11-25); X-3 (live reads 2026-11-25) | none | X-2 (owner: do not delete now); X-4 (watch only) |

## Executive summary: what bites first

| Area | First limit | Status | Rows |
|---|---|---|---|
| Ingestion | The dev sync of 2026-11-24 failed on a GitLab 401, not a timeout. In code, 1 batch timeout failed the whole source run. | Timeout: done (D-136). 401: open. | ING-1, ING-13 |
| Knowledge base and generation | The daily cap bites first: 10 at review time, 125 since D-147. CDK defaults `maxTokens` to 800, so that concern is void. | Done | KB-1 |
| UI scalability | A gateway 429 showed "Request failed with status 429". 1 user could take all 20 Lambda slots. | Done: 1 in flight per user, 18 in total (D-139, D-141); kind `request/rate-limited` (D-143) | UI-1, UI-2 |
| UI docs and stack | The frontend plugin supports only the legacy Backstage frontend system, and no doc said so. | Done (D-157) | FE-1 |
| Slides | The deck showed a stale "live" demo and test count. It hid first-import size and timeout facts. | Done in the deck | SL-1 to SL-8 |

## 1 Ingestion

Timeouts came first in the review. Then:

- **Dev now runs Shape C.** HEAD `fc1f4bf` was deployed on 2026-11-25, so ExportAll and IngestAll exist in dev (D-133).
  Before that, dev ran the old `SyncWorkflow` with the D-96 time budget. Local vitest timeouts are iCloud I/O
  (root `AGENTS.md` Gotchas).
- **Last known dev failure (CONFIRMED, owner's OpsAlerts email).** The sync at 2026-11-24T15:00:00Z failed with
  `SourceUnavailable`: "cannot list any allowlisted scope: {'meridian/handbook': 'HTTP Error 401: Unauthorized'}".
  The old rule `RagIngestionStack-SyncWorkflowSyncSchedule...` started it, through `common/engine.py` `run_sync` (deleted, D-135).
- **It is a token rejection, not a timeout.** The fail-closed path worked as designed.

| ID | Suggestion | Why | Priority | Effort | Evidence | Status |
|---|---|---|---|---|---|---|
| ING-13 | Rotate or replace the dev GitLab token. Then confirm it can list `meridian/handbook`. | The 2026-11-24 15:00 UTC dev sync failed with HTTP 401 on `meridian/handbook`. No GitLab sync can succeed until this is fixed. | P0 | S | Owner's OpsAlerts email, 2026-11-24T15:00:00Z (`SourceUnavailable`) | CONFIRMED (live 2026-11-25): 17 of 17 sync executions, 2026-11-18 to 2026-11-25T03:00Z, failed on `meridian/handbook` HTTP 401; secret `GitlabTokenE4430C99-8cHJTQd7LPDa` `LastChangedDate` 2026-11-18T13:39:49Z |
| ING-1 | Catch `States.Timeout` and `Sandbox.Timedout` on `ExportBatch`. Return `{index, complete: false}`, so `summarise` gives `incomplete` and IngestAll still ingests. | At review, 1 batch timeout skipped all later batches and the ingest (T2). An oversized new scope blocked batch 0 on every run (T3). | P0 | S (fitness test `sync-machines` changes; ADR note) | At review: `infra/constructs/sync-steps.ts:150` (retries only "exporter busy"), then `:162` (Map catch to release and fail). Now: `:161` catches the batch timeout; the Map catch is `:173`. `ingestion/common/protocol.py:54` (new scopes first) | **DONE (D-136).** CONFIRMED (code); occurrence RULED OUT in dev (live 2026-11-25): 0 "timed out" log lines and 0 `TimedOut` events in 14 days; **BUILT 2026-11-25** on `feat/scale-and-context` (D-136); deployed to dev 2026-11-25 |
| ING-2 | Add a `Retry` on `GetIngestionJob-<s>` for `States.Timeout`, `InternalServerException` and `ServiceUnavailableException` (3 attempts, backoff; built with 4). Raise `getJobTimeout` from 10 s to 30 s. | 1 slow read now goes to `NotifyHold` and holds the lock for 24 h 30 min (T6, D-134). A read is safe to retry. | P0 | S | `infra/constructs/ingest-all-construct.ts:241`; `infra/constructs/sync-timing.ts:25`, `:105-108` (`GET_JOB_RETRY`, 4 attempts) | **DONE (D-136).** CONFIRMED (code); occurrence RULED OUT in dev (live 2026-11-25): IngestAll first deployed 2026-11-25, never ran; **BUILT 2026-11-25** on `feat/scale-and-context` (D-136); deployed to dev 2026-11-25 |
| ING-3 | Lower the guessed-weight risk now: lower `batchBudgetSeconds` or raise `newScopeCalls` in the contract. | The weights are guesses. 5 Confluence spaces of 1,000 pages need about 16.8 min, over the 900 s Lambda limit (T1). | P0 | S (1 number; both sides read it, D-131) | `contracts/sync-protocol.contract.json:23-26` | CONFIRMED (arithmetic); real sizes UNVERIFIED |
| ING-4 | Deploy HEAD to dev (the 69e deploy), so ExportAll and IngestAll replace the old `SyncWorkflow`. After ING-13, run 1 real-size sync. Read `RAG_INGEST_SCOPE_DONE` and `REPORT Duration` log lines. | At review, dev was stale: it fired `SyncWorkflowSyncSchedule` and `run_sync`, which HEAD deleted (D-135). A real run is the only way to move T1, T4, T5, T7 and T8 to CONFIRMED. Needs `aws login` first (X-3). | P0 | M | OpsAlerts email, 2026-11-24 (old rule and `run_sync` in the trace); D-133 ("built, not deployed"); `docs/live-proof-2026-11-18.md` | **PARTLY DONE:** HEAD in dev; no real-size sync yet. Dev stale CONFIRMED (live 2026-11-25): `SyncWorkflowSyncMachine785C2C24` and 2 ENABLED `SyncSchedule` rules; HEAD `fc1f4bf` deployed 2026-11-25, ExportAll and IngestAll now exist; timing rows UNVERIFIED (no sync run, token 401) |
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
| KB-1 | ~~Set `"generationMaxTokens": 800` in `deployment/production.json` (dev already uses 800).~~ No change needed (see Status). | Bedrock reserves `input + max_tokens` per request against TPM. Without a limit the system may top out near 1 question/s. 800 gives about 8 times more headroom and bounds cost. | P0 | S (config, deployer-safe) | `deployment/production.json` (no `generationMaxTokens`); https://docs.aws.amazon.com/bedrock/latest/userguide/quotas-token-burndown.html | **DONE: no change needed (D-157).** CONFIRMED (config); dev value CONFIRMED (live 2026-11-25): query Lambda `GENERATION_MAX_TOKENS` = 800; default `max_tokens` of `RetrieveAndGenerate` UNVERIFIED. **NO CHANGE NEEDED (code, 2026-11-25):** without the context, CDK sets 800 for every environment, production too (`DEFAULT_GENERATION_MAX_TOKENS`, `infra/config.ts:147`, `:162`; read in `infra/retrieval-stack.ts:75`; since `d1cd457`, D-57). The `production.json` key is `generationMaxOutput`, not `generationMaxTokens` (`infra/deployment-config.ts:43-45`) |
| KB-2 | Run 1 dev load test before the cap goes up, through the Backstage backend. Load: 5, 10 and 20 questions/s for 5 min each. Record p50/p95 per stage, throttles and `TransactionConflict`. Then read the applied quotas with Service Quotas. | Every quota and latency number here is a published default or an estimate. The account is shared with another project (D-21). Also merges the UI report's load-test item. | P1 | M | No load test recorded (earlier genai-lens finding 8) | Quotas read (live 2026-11-25): Haiku 4.5 cross-region 5,000,000 TPM and 10,000 RPM; load test UNVERIFIED |
| KB-3 | Align the stage throttle with function capacity: rate about concurrency / p95 (about 3 rps), burst about 20. Raise both together later. | The stage admits 20 rps and burst 40, but reserved concurrency 20 serves only about 1 to 3 questions/s. The excess becomes Lambda throttles, not clean 429s (failure-modes Q2.2). See also UI-2. | P1 | S (constant + fitness test) | At review: `infra/constructs/query-api-construct.ts:93-96`, `:322`, `:434-435`. Now: `:93`, `:101-102`, `:334`, `:443-444` (rate 3, burst 10) | **DONE (D-139, D-141).** CONFIRMED (live 2026-11-25): stage `prod` rate 20, burst 40; reserved concurrency 20; latency UNVERIFIED under load (77 dev invocations in 14 days: max 4.9 s); **BUILT 2026-11-25** on `feat/scale-and-context` (D-139, D-141); deployed to dev 2026-11-25; the stage burst does not stop a parallel burst (D-141 live check) |
| KB-4 | Deduplicate passages (by source and text) before you build `evidenceText` for the grounding check. (Built with the exact text only as the key, D-156.) | `RetrieveAndGenerate` repeats references. Duplicates raise grounding text units: about 30 % of the cost, and a quota of 106 units/s. | P1 | S (run the eval gate) | `src/modules/answering/answer-policy.ts:71` (joins every passage), `:73` | **DONE (D-156).** CONFIRMED (code); quota CONFIRMED (live 2026-11-25): L-086556D1 = 106 text units/s; **BUILT 2026-11-25** (D-156); deployed to dev 2026-11-26 00:01 UTC; not exercised live (empty corpus) |
| KB-5 | Cost guard: replace the 2-item transaction with 1 conditional `UpdateItem` on the counter. Read the kill switch with a 5 to 10 s cache. Add jittered backoff. (Built differently: a strongly consistent kill-switch read, no cache, D-138.) | Every request contends on 2 hot items. About 10 simultaneous admissions can cancel each other and give 502s. | P1 | M (ADR-0007 amendment; owner decision) | `src/adapters/dynamo/dynamo-cost-guard.ts:67-73`, `:81-107` | **DONE (D-138).** CONFIRMED (code); burst level UNVERIFIED; **BUILT 2026-11-25** on `feat/scale-and-context` (D-138); deployed to dev 2026-11-25 |
| KB-6 | Allow 2 to 3 SDK attempts on calls that add no model spend: freshness `BatchGetItem`, `ApplyGuardrail`, the judge and `PutLogEvents`. Keep 1 attempt on `RetrieveAndGenerate`. | A short throttle after the paid generation now becomes a 502. | P1 | S (ADR-0007 amendment) | `src/adapters/aws-client-config.ts:10` | **DONE (D-138).** CONFIRMED (code); **BUILT 2026-11-25** on `feat/scale-and-context` (D-138 (owner: no extra retries on the judge or ApplyGuardrail)); deployed to dev 2026-11-25 |
| KB-7 | Run the grounding check and the answerability judge in parallel. Keep the same decision rule. | Saves about 0.3 to 0.6 s per answer. `AnswerPolicy.finalise` stays the only gate (rule 5). | P2 | S | `src/modules/answering/answer-policy.ts:73`, `:90` | CONFIRMED (sequence); saving UNVERIFIED |
| KB-8 | Move the 15:00 UTC sync to 12:00 UTC, at lunchtime, when query traffic is lower. Owner decision 2026-11-25: 03:00 + 12:00 UTC. | Titan V2 is 300,000 TPM, not adjustable. Semantic chunking embeds every changed sentence. | P2 | S (`sync-timing.ts`, fitness tests) | `infra/constructs/sync-timing.ts:43` | **DONE (D-137).** Quota CONFIRMED (live 2026-11-25): L-DE641971 = 300,000 TPM, not adjustable; KB embeds with `amazon.titan-embed-text-v2:0`; effect on queries UNVERIFIED; **BUILT 2026-11-25** on `feat/scale-and-context` (D-137); deployed to dev 2026-11-25 |
| KB-9 | Raise reserved concurrency (for example 50) and request higher Haiku 4.5 TPM and grounding quotas. Do it only after KB-1, KB-3, KB-4 and KB-2. | Linear gain up to the fixed `RetrieveAndGenerate` limit of 20/s per Region. | P2 | S (config + quota requests) | `infra/constructs/query-api-construct.ts:93` | Applied quotas CONFIRMED (live 2026-11-25): Lambda account concurrency 400; Haiku 4.5 cross-region 5,000,000 TPM; RetrieveAndGenerate 20/s |
| KB-10 | Streaming of progress events (`retrieving`, `checking`), with the answer sent only after `AnswerPolicy` passes. Do not stream raw tokens. Also answers UI-4. | The user sees nothing for the whole answer time. Streaming also removes the 29 s ceiling. | P2 | L | REST API `BUFFERED` default; https://docs.aws.amazon.com/apigateway/latest/developerguide/response-transfer-mode.html | CONFIRMED (no streaming) |
| KB-11 | Past about 15 questions/s: use `GENERATION_PATH=converse`, or an answer cache keyed on normalised text and index watermark. | `RetrieveAndGenerate` is 20/s per Region and cannot be raised. The Converse path loses sessions (D-120). | P2 | L (ADR) | https://docs.aws.amazon.com/general/latest/gr/bedrock.html | CONFIRMED (live 2026-11-25): L-AFA1CDAB = 20/s, not adjustable |

Not a suggestion, a fact: the daily cap bites first.

- At review time it was 10 (ADR-0007).
- Since D-147 (2026-11-25), production is 125 (`deployment/production.json:9`), for about 25 expected daily users.

## 3 UI: scalability

| ID | Suggestion | Why | Priority | Effort | Evidence | Status |
|---|---|---|---|---|---|---|
| UI-1 | In `toRagError`, map 429 and 502/503/504 without an `error` field to a "busy, try again" kind. In the router, rewrite any non-contract body to a contract error. | The gateway 429 body is `{"message": ...}`, so the user sees "Request failed with status 429". | P1 | S | `frontend/packages/rag-chat-core/src/client.ts:293-305`; `frontend/packages/backstage-plugin-rag-backend/src/router.ts:96` | **DONE (D-143).** CONFIRMED (code); gateway body UNVERIFIED. BUILT 2026-11-25, D-143 (kind `request/rate-limited`; the router rewrite was not built, see D-143) |
| UI-2 | Add a per-user limit in the router: 1 in-flight `/query` per user hash (owner decision 2026-11-25). Add a token bucket (for example 10/min). Abort the upstream fetch when the client disconnects. | The backend is the only API caller. At review, 1 user with many tabs could take all 20 slots. A closed tab still spends a Lambda slot and Bedrock cost. Pairs with KB-3. | P1 | S | At review: `frontend/packages/backstage-plugin-rag-backend/src/router.ts:84-100` (no limit, no close abort). Now: `router.ts:51-54` (1 per user, 18 in total, 10/min, burst 5) | **DONE (D-139, D-141).** CONFIRMED (code); **BUILT 2026-11-25** on `feat/scale-and-context` (D-139, D-141); deployed to dev 2026-11-25; the stage burst does not stop a parallel burst (D-141 live check) |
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
| FE-1 | Add a "Compatibility" box to the plugin README: tested Backstage packages, "legacy frontend system only", React 18 only. | A host on the new frontend system cannot follow the install steps, and no doc says so. | P1 | S | `frontend/packages/backstage-plugin-rag/README.md:91-120` | **DONE (D-157):** README "Compatibility" box. CONFIRMED (docs) |
| FE-2 | Add `pnpm install --frozen-lockfile` and a "Prerequisites" line (Node 24 from `.nvmrc`, pnpm through corepack). Set frontend `engines.node` to `>=24`. | A new developer gets "Cannot find module" on the first build. The frontend says Node `>=20`; the root says `>=24`. | P1 | S | `frontend/README.md:14`; `frontend/package.json:7`; `package.json:5` | **DONE (D-157):** `engines.node` `>=24` (`frontend/package.json:7`). CONFIRMED |
| FE-3 | Fix 3 stale comments. 1: the npm reason in `.gitlab-ci.yml:117-118`. 2: "footer metadata" in `RagChat.tsx:59` (removed by D-119). 3: the `/rag` route example (README uses `/ask-docs`). | The `RagChat` JSDoc is its public description. | P1 | S | `frontend/packages/rag-chat-ui/src/RagChat.tsx:59`; `frontend/packages/backstage-plugin-rag/src/routes.ts:6` | **DONE (D-157):** 3 comments fixed. CONFIRMED |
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

## 4 Slides

The deck is `presentation/slidev/slides.md` (26 slides). Priority P0 here means "before the next talk".

| ID | Suggestion | Why | Priority | Effort | Evidence | Status |
|---|---|---|---|---|---|---|
| SL-1 | Say "semantic chunking is deployed in dev, not yet run on real pages". Date the 11 of 11 proof as "before the chunking change". Offer no live demo. | Deploy 12 put `gitlab-sem` and `confluence-sem` in dev, and the dev corpus now has 0 objects. | P0 | S | Slides 4, 5, 13, 23; `infra/constructs/s3-vectors-kb-construct.ts:174` | **DONE in the deck:** "not yet run on real pages" (`slides.md:124`, `:466`). CONFIRMED (live 2026-11-25): corpus bucket 0 objects; `-sem` ingestion jobs scanned 0 documents |
| SL-2 | Label the slide 6 answer "recorded 18 Nov, before the redeploy". Add "dev is empty today; the GitLab token is missing" to the notes. | The "live" framing fails if someone asks for a demo. | P0 | S | Slides 6, 23 | **DONE in the deck:** "the dev corpus has 0 objects today" (`slides.md:466`, `:760`). Dev empty CONFIRMED (live 2026-11-25); "token is missing" RULED OUT (live 2026-11-25): the token is present and rejected with HTTP 401 |
| SL-3 | Add 1 honest size line on slide 15 or 23: "960 projects, about 6 h first import, assumed weights. Timeout 24 h, then resume. Not run at scale yet." Move "no clock checks" to the notes. | The deck presents "no clock checks" as a strength and hides the size limits. Matches ING-3 and ING-4. | P0 | S | `presentation/slidev/slides.md:431` | **DONE in the deck:** "960 projects ... about 6 hours, an assumption" (`slides.md:465`, `:863`). CONFIRMED |
| SL-4 | Replace "GitLab about 8 runs (4 days)" with "1 run, about 6 h (assumed weights)". | The note describes the v5.2 plan, not the built v5.3 code. | P0 | S | `presentation/slidev/slides.md:436` | **DONE in the deck** (`slides.md:465`, `:863`). CONFIRMED |
| SL-5 | Add "the batch sizes are estimates" to the slide 15 Say text. | An expert will ask how batches are sized. | P0 | S | `contracts/sync-protocol.contract.json:23-26` | **DONE in the deck:** "The batch sizes are estimates" (`slides.md:858`). CONFIRMED |
| SL-6 | Replace "835 tests passed" with "844 tests (19 Nov)" or drop the number. Keep "10 of 14" only with its date. | 835 is stale; the slide mixes 3 dates. | P1 | S | `presentation/slidev/slides.md:670`, `:687`, `:695` | **DONE, then superseded:** the slide says 946 tests (25 Nov); `slides.md:762` notes a newer run of 1005. CONFIRMED (slide); 844 from a local check log |
| SL-7 | Cut the slide 15 and 16 notes by about 40 %, or merge them into 1 slide with 2 clicks. | The Say text is about 3,060 words, about 23.5 min. Only 3 min remain for questions. | P1 | M | Word count of the Say blocks | **DONE in the deck.** CONFIRMED |
| SL-8 | Wording fixes: freshness "about a day old if 1 run fails" (slides 12, 21, 22); "Managed KB is cheaper to run (59 against 77 USD); we chose control" (19); "At most about 3 USD a month today" (22); "5 content filters and prompt attack" (18); "our lists name 960 projects and 127 spaces; today we index none" (2); "never run against real Confluence" (14). | Each claim is right only with the added words. | P1 | S | `infra/constructs/sync-timing.ts` (lock and silence numbers); `infra/constructs/query-api-construct.ts:67-76` | **DONE in the deck:** "59 against 77 USD" (`slides.md:533`); "Today we index none" (`:55`). CONFIRMED |
| SL-9 | Check which prompt dev runs before you say "built-in prompt" (slides 6, 20). | Nobody confirmed whether deploy 12 included the prompt file (D-129). | P1 | S | `infra/prompts/generation-prompt.txt` | UNVERIFIED |
| SL-10 | Give the closing slide a URL or QR code. Write "Jira (only with per-user access)" on slide 25. | Open since the 2026-11-19 review. | P2 | S | Slides 25, 26 | **DONE in the deck:** Jira with per-user access (`slides.md:904`, `:915`). CONFIRMED |

The iCloud copy `presentation/slidev/slides 2.md` is older and still shows the v5 design. X-2 deletes it.

## 5 Cross-cutting

| ID | Suggestion | Why | Priority | Effort | Evidence | Status |
|---|---|---|---|---|---|---|
| X-1 | Fix Mermaid diagrams in the dark (slate) palette, site-wide. Likely fix: remove the fixed white canvas, or give it a per-scheme colour. Check in a browser in both palettes. | The diagrams are nearly unreadable in dark mode (for example `docs/02_architecture_diagrams.md`, `docs/system/system-map.md`). The first guess blamed `mermaid-init.js`, but it passes no theme: Material applies the dark Mermaid theme. `extra.css` then forces a white background, so light dark-theme text sits on white. | P1 | S | `docs/stylesheets/extra.css:428-433`; `docs/javascripts/mermaid-init.js:4-7`, `:12-13` | **DONE.** FIXED 2026-11-25: cause CONFIRMED as `docs/stylesheets/extra.css:433` (`background: #ffffff` for all schemes); now `var(--rag-surface)`. Checked in Chrome in both themes on 4 pages; `mkdocs build --strict` exit 0. |
| X-2 | Delete the iCloud duplicate files ("* 2.*", "* 3.*"). Compare each with its original first; keep the newer content. Then add a local check that fails on new ones, in `./scripts/doctor.sh` and at the start of `pnpm run check`. | 456 such files exist (outside `.git`, `node_modules`, `cdk.out`, `site`): 198 in `presentation`, 95 in `ingestion`. `.gitignore` hides them, so a CI test cannot see them. `ASSET_EXCLUDE` does not exclude them, so a `* 2.py` can enter the exporter zip. | P0 | S | `.gitignore:30`; `mkdocs.yml` `exclude_docs`; `infra/constructs/python-export-lambda.ts:34` | CONFIRMED (find count, 2026-11-25); 223 at 21:30 UTC (same `find` exclusions). Owner, 2026-11-25: do not delete now |
| X-3 | Run `aws login`, then repeat the live reads: Step Functions executions, Lambda `Duration`/`Errors`/`Throttles`, ingestion job statistics, Service Quotas. | The AWS session expired during the review. No finding here is confirmed from live data. | P0 | S | `aws sts get-caller-identity` error in all 3 scalability reports | **DONE.** CONFIRMED (the error); live reads done (live 2026-11-25), see `.claude/reports/live-verify-and-deploy-2026-11-25.md` |
| X-4 | Watch item only: Zensical. The owner decided not to migrate. Recheck only if Material for MkDocs support ends. | No action now. | P2 | none | Owner decision, 2026-11-25 | n/a |

## Do first

Ordered. None of these 10 items crosses a one-way door.

1. **ING-13, X-3 and ING-4:** fix the dev GitLab token (401) and run 1 real-size sync. Login and the HEAD deploy are done (X-3; ING-4 partly done). The sync turns most UNVERIFIED rows into facts.
2. **ING-1:** treat an export batch timeout as `incomplete`, so the run still ingests what it exported. **Built (D-136).**
3. **ING-2:** retry `GetIngestionJob` and raise its timeout to 30 s. Then 1 slow read cannot hold the lock for 24 h 30 min. **Built (D-136).**
4. ~~**KB-1:** set `generationMaxTokens: 800` in `deployment/production.json` (config only).~~ Not needed: CDK defaults to 800 (KB-1 row).
5. **ING-3:** lower the guessed batch weights in the contract until ING-7 measures them.
6. **X-2:** delete the iCloud duplicates and add the local check. **Owner, 2026-11-25: do not delete now.**
7. **SL-1 to SL-5:** make the deck honest about the dev state and the sync size, before the next talk. **Done in the deck.**
8. **UI-1:** show a clear "busy, try again" message for gateway 429s and bodies outside the contract. **Built (D-143).**
9. **KB-3 with UI-2:** align the stage throttle with Lambda capacity, and add a per-user limit in the Backstage backend. **Built (D-139, D-141).**
10. **KB-4:** deduplicate passages before the grounding check; run the eval gate. **Built (D-156).**

**One-way doors** (root `AGENTS.md`, "One-way doors"). Keep these out of any scaling change:

- KB chunking settings. A change replaces the data source and must change the `-sem` name suffix (ADR-0021, D-128).
- The vector index dimension, metric and `nonFilterableMetadataKeys`. A change replaces the index; the fixed KB name then fails with a 409 (D-22).
  So do not change the embedding model or dimension to save cost or latency.
- The sidecar metadata budget: 1 KB and 35 keys per vector under a Bedrock KB (D-25, D-44).
- A custom generation prompt must keep `$search_results$` and `$output_format_instructions$`.

Near-one-way: ING-7 changes the Sync State format. An older format fails closed (D-127), so it needs a one-time migration.
Webhooks (a later option after ING-8) add a public endpoint; that is a security decision.

## Questions for the owner

1. Have you seen a real timeout, or was the failure this 401 (dev sync, 2026-11-24 15:00 UTC, `meridian/handbook`)? If a real timeout: which Lambda or state machine, in dev or in local tests? At the time, dev ran the old `SyncWorkflow`. Since 2026-11-25 it runs Shape C (D-133, D-135).
2. Which GitLab plan does the company use? It sets the real rate limit (ING-6).
3. What are the largest GitLab repository (file count) and the largest Confluence space (page count)? They set ING-5 and ING-10.
4. ~~When will the daily cap of 10 go up, and to what?~~ Answered: 125 a day for about 25 users (D-147). Still open: the peak questions per minute.
5. ~~Do you accept a kill switch that is eventually consistent by a few seconds (KB-5)? Do you accept SDK retries on cheap calls (KB-6)?~~ Answered: strong kill-switch read, retries by call (D-138).
6. ~~Is a 19:00 UTC second sync acceptable instead of 15:00 (KB-8)?~~ Answered: 03:00 and 12:00 UTC (D-137).
7. Will the company Backstage host move to the new frontend system, and which Backstage release does it run (FE-1, FE-4)?
8. When is the next talk? It sets the priority of SL-1 to SL-10.
9. May the builder delete all iCloud duplicates after a content check, including the 198 under `presentation/` (X-2)?
