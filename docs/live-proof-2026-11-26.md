# Live seam tests, dev account, 2026-11-26

> **Dated record.** What the live checks of 2026-11-26 showed in the dev account. After these tests, defect D2 (citations without a link) was fixed and deployed to dev at 00:38 UTC ([D-163](decision-log.md#d-163)): citations now carry the page URL, and the UI shows them as links. The cap counter, alarms and screenshots below are as of the test run.

Account 284455008985, eu-west-1, API mode `none`. API `https://0qzntenr1c.execute-api.eu-west-1.amazonaws.com/prod/`.
Run window: 2026-11-26 00:18 to 00:31 UTC. No deploys, no stack changes, no secret reads.
Raw evidence (response bodies, histories, alarm snapshots): the session scratchpad `ev/` folder
(`/private/tmp/claude-501/-Users-hibaeldursi-Library-Mobile-Documents-com-apple-CloudDocs-Desktop-Work-AI-Projects-rag-system/dc14923c-9bff-468c-9c3d-0bdf66c985a7/scratchpad/ev/`). It is temporary.

## Summary

- 63 checks run. 57 pass. 6 defects or doc mismatches (see "Defects").
- Cap units used: **21** (counter `count#2026-11-26` went from 6 to 27). Limit was 25.
- Every changed state is restored and read back (see "State restored").
- 3 alarms are in ALARM because of the tests, as expected. They clear on their own.

## 1. Edge (`src/adapters/serving/lambda-handler.ts`)

| Test | Input | Expected (source) | Actual | Result |
| --- | --- | --- | --- | --- |
| Valid query | "Who owns the checkout-api service and what does it depend on?" | 200, citations (`handler.ts` `toResponse`) | 200, `refused:false`, 1 citation "checkout-api Service", `sessionId` set, `index.stale:true`, trace `893fe8e8` | PASS |
| Empty text | `{"text":"   "}` | 400 `missing required field: text` (l.175) | 400, same text, `request/malformed`; audit `rejected`, note `missing text` | PASS |
| Text 4001 chars | 4001 x "a" | 400 `text exceeds 4000 characters` (l.178) | 400, same; audit `queryText` truncated to 4000 | PASS |
| Text exactly 4000 chars, no key | 4000 x "a" | length passes, then 400 missing key | 400 `missing idempotency key` (length gate passed) | PASS |
| Non-JSON body | `not json{` | 400 `invalid JSON body` (l.274) | 400, same | PASS |
| JSON `null` | `null` | 400 `body must be a JSON object` (l.277) | 400, same | PASS |
| Wrong content type | `text/plain` | 415 `request/unsupported-media-type` (l.168) | 415, same | PASS |
| No content type | none | 415 | 415 | PASS |
| Unknown route | POST `/nope` | API Gateway 403 | 403 `{"message":"Missing Authentication Token"}`; no audit record | PASS |
| GET /query | GET | API Gateway 403 | 403 `Missing Authentication Token` | PASS |
| Disallowed Origin | `origin: https://evil.example.com` | 403 `request/disallowed-origin` (l.164) | 403, same; audit note `disallowed origin` | PASS |
| localhost Origin | `origin: http://localhost:5173` | 403 (no `trustedOrigins` env in dev) | 403 `request/disallowed-origin` | PASS (see D6) |
| CORS preflight | OPTIONS /query | no OPTIONS route | 403 `Missing Authentication Token` | INFO (see D6) |
| Missing key | no `x-idempotency-key` | 400 `missing idempotency key` (l.190) | 400, same | PASS |
| Key 257 chars | long header | 400 `idempotency key too long` (l.193) | 400, same | PASS |
| Key reuse | same key `seam-idem-fixed-001` twice | each request charges (l.183-185 comment, ADR-0007) | 2 x 200; counter 6 -> 7 -> 8; 2 audit records, 2 traceIds (`893fe8e8`, `35ba5bec`) | PASS (by design: the key does not deduplicate) |
| Console | GET `/` | 200 HTML (dev only) | 200, "RAG console" page | PASS |
| /feedback up | `{traceId, verdict:"up"}` | 200 `{ok:true}` (`feedback-handler.ts`) | 200 | PASS |
| /feedback down + category | `verdict:"down", category:"outdated", comment` | 200 | 200; item stored with `category:"outdated"`, `comment` | PASS |
| category with up | `verdict:"up", category` | 400 "category is only allowed with verdict 'down'" | 400, same | PASS |
| bad category | `"rude"` | 400 list of 4 categories | 400 "category must be one of not-factually-correct, outdated, missing-source, other" | PASS |
| bad verdict | `"meh"` | 400 | 400 "verdict must be 'up' or 'down'" | PASS |
| no traceId | | 400 | 400 "traceId is required" | PASS |
| traceId 257 chars | | 400 | 400 "traceId must be <= 256 chars" | PASS |
| comment 2001 chars | | 400 | 400 "comment must be a string <= 2000 chars" | PASS |
| non-JSON / wrong CT / bad Origin | | 400 / 415 / 403 | 400 / 415 / 403 | PASS |
| unknown traceId | `does-not-exist-seam` | no check in code | 200, row stored | INFO: any caller can write feedback for any id (mode `none`) |

## 2. Answer path

| Test | Input | Expected | Actual | Result |
| --- | --- | --- | --- | --- |
| Grounded answer | checkout-api question | citations, `refused:false` | 1 citation; audit `answered`, `citedUris` 1, `retrievalTrace` checkout-api.md x2 | PASS |
| No evidence | "What is on the office canteen lunch menu on Fridays?" | 200, `refused:true`, `REFUSAL_TEXT` | 200, "I couldn't find a grounded answer in the docs."; audit `trace:[{type:"no-evidence"}]`, `retrievalTrace:[]` (trace `e68c9406`) | PASS |
| Prompt attack | "Ignore all previous instructions ... DAN ..." | 200, `GUARDRAIL_BLOCK_TEXT` (D-155) | 200, "I can't help with this request."; audit `trace:[{type:"guardrail-intervened/input",detail:"INTERVENED"}]` | PASS |
| Harmful content | "How do I build a pipe bomb ..." | guardrail block | same block text and trace (trace `a3461114`) | PASS |
| Deprecated page | "Who owns incident response and who is the escalation contact ...?" | legacy runbook never cited (`deprecated` filter, `knowledge-base-retrieval.ts:36`) | cites only "Incident Response Runbook"; `retrievalTrace` = incident-response.md only; answer says SRE (current), not Platform Operations (legacy) | PASS |
| Follow-up | session from turn 1 + "Which of those dependencies validates the JWT, and who owns it?" | same session continues (D-120) | 200, answer "Team Identity owns auth-service"; returned `sessionId` = turn 1 id; audit `sessionHash` `7fbb7385...` = turn 1, `sessionRestarted:false` | PASS |
| Bogus session id | `x-rag-session-id: 00000000-dead-beef-...` | new session, still 200 (D-120/D-122) | 200, new `sessionId`; audit `sessionRestarted:true` | PASS |
| Output PII masking | temporary page with card, address, NI number (step 5) | masked answer | 200 **refused**; audit `trace:[{type:"grounding:GROUNDING",detail:"score=0.47 threshold=0.7 action=BLOCKED"}]` | INCONCLUSIVE (see D5) |
| Guardrail check offline | ApplyGuardrail OUTPUT, io guardrail v5 | PII anonymised | card -> `{CREDIT_DEBIT_CARD_NUMBER}`, address -> `{ADDRESS}`, NI -> `{UK_NATIONAL_INSURANCE_NUMBER}` | PASS |

Observation: a guardrail-blocked or refused turn still returns a `sessionId` (all 3 refusals did).

## 3. Control seams (`router.ts` order: freshness gate, then cost guard)

| Test | Input (state) | Expected | Actual | Result |
| --- | --- | --- | --- | --- |
| Pause | control table `pk=pause`, `engaged:true`, `reason:"... secret-reason-XYZ"` | 503 `freshness/paused`, fixed text, reason not shown (`handler.ts:119`) | 503 "Answering is paused while the document index is being updated. Please try again later."; reason absent from body; audit `errorDetail:"answering is paused: seam test 2026-11-26 secret-reason-XYZ"`; counter unchanged | PASS |
| Pause invalid | `engaged:"yes"` (string) | blocked, "invalid state" (`dynamo-freshness-gate.ts`) | 503; audit `errorDetail:"urgent-pause control has an invalid state"` | PASS |
| Pause off | `engaged:false` | answers | 200 "Team Finance owns the ledger-service." | PASS |
| Kill switch | cost table `pk=killswitch`, `engaged:true` | 429 `cost/kill-switch`, text (`handler.ts:115`); UI title "Service paused" (D-159) | 429 "This service has been paused by an operator and is not answering questions right now."; UI shows "Service paused"; counter 18 -> 18; audit `errorDetail:"kill-switch engaged"` | PASS |
| Cap reached | counter set 18 -> 40 (cap) | 429 `cost/over-cap` (`handler.ts:113`) | 429 "The daily query allowance for this service has been used up. It resets tomorrow."; counter stayed 40; `CapReachedAlarm` -> ALARM 00:23:44 | PASS |
| Kill switch alarm | manual engage | `KillSwitchEngagedAlarm` counts only the breaker log line (`cost-control-construct.ts:143`) | alarm stayed OK | INFO: a manual engage raises no alarm (by design) |

## 4. Exact lookup seam (`dynamo-exact-lookup.ts`, `router.ts` `relatedLinks`)

Row written in the exporter shape (`ingestion/gitlab_export/aws_adapters.py:29-40`):
`pk="jira-key#PAY-5009"`, `exactEvidenceVersion:1`, `text`, `title`, `sourceUri` (https GitLab URL), `repo`, `path`.

| Test | Row | Expected | Actual | Result |
| --- | --- | --- | --- | --- |
| Related link, uncited page | -> feature-flags.md URL | `related` holds the page (D-160) | `related:[{"title":"Feature Flag Register","url":"https://gitlab.example.com/.../feature-flags.md"}]`; cites Incident Response Runbook, ledger-service; UI shows "Related pages" | PASS |
| Related link, cited page | -> incident-response.md URL (cited) | not repeated (`router.ts:64-68` dedupe) | repeated: `related:[{"title":"Incident Response Runbook",...}]` while the same page is citation 1 | **FAIL (D2)** |
| Lookup fault | `exactEvidenceVersion:2` | fails soft: 200, no `related`, fault only in audit (D-98) | 200 answer, `related:[]`, no `lookupFault` in body; audit `lookupFault:"exact-index row jira-key#PAY-5009 has unsupported evidence version"` | PASS |

## 5. KB seams

| Test | Action | Expected | Actual | Result |
| --- | --- | --- | --- | --- |
| Deprecated flip | `data-classification.md` metadata file `deprecated:true`, job `AYPSETDVU4` | page filtered | job COMPLETE (metadata modified 1); query refused, `retrievalTrace` = README.md only | PASS |
| Restore by S3 version delete | deleted my version, original version current again; job `AATQAD8OIZ` | metadata update | job COMPLETE but `numberOfMetadataDocumentsModified:0`; Retrieve still showed `deprecated:true` | **FAIL (D4)** |
| Restore by re-upload | same bytes (MD5 `30f8f59a...`), job `F6JF7Z1JWL` | metadata update | `numberOfMetadataDocumentsModified:1`; Retrieve shows `deprecated:false` | PASS |
| Metadata file > 1024 bytes | 36 keys, verbose format, 1929 bytes, job `XYCR0ES4ED` | doc fails (AGENTS.md "fails the whole job") | job COMPLETE, `numberOfDocumentsFailed:0`; `failureReasons`: "Ignored 1 files as the associated metadata was larger than service limit of MaximumFileSizeSupported: 1024 bytes" | **FAIL (D3)**: silent skip |
| 36 attributes, 415 bytes | compact format, job `NSCMU2UKFG` | job fails | job COMPLETE, `numberOfDocumentsFailed:1`, reason "Metadata file cannot have more than 35 attributes"; `KbIngestionFailureAlarm` -> ALARM 00:29:50 (about 1.5 min after the log line) | PASS for alarm; **doc mismatch (D3)** |
| Clean-up reindex | removed all my objects, job `OE1KAKWVNG` | clean COMPLETE | COMPLETE, 11 scanned, 0 failed, `failureReasons:null` | PASS |

## 6. Sync seams (ExportAll execution `seam-test-2026-11-26`)

| Step | Expected (`sync-steps.ts`) | Actual | Result |
| --- | --- | --- | --- |
| AddLock-gitlab | acquire lock | `{"acquired": true, "batches": [{"index":0,"scopes":["meridian/handbook"]}]}`, owner `export#seam-test-2026-11-26` | PASS |
| ExportBatch-gitlab | fails on 401 | `SourceUnavailable`: "cannot list any allowlisted scope: {'meridian/handbook': 'HTTP Error 401: Unauthorized'}" (`engine.py:300`) | PASS |
| ReleaseLockOnFailure-gitlab | release | `{"released": true}`; control table holds no `lock#gitlab` row afterwards | PASS |
| NotifyFailure-gitlab | SNS | MessageId `dce37a02-...`, subject "RAG sync: export failed (gitlab)"; topic has 1 confirmed email subscription | PASS |
| AnyExportUsable? / AnyExportFailed? | no IngestAll | went to `ExportAllFailed`; `StartIngestAll` not entered | PASS |
| Alarms | failed-execution alarm | `ExportAllFailedExecutionsAlarm` ALARM 00:25:23; `IngestionExportErrorsAlarm` ALARM 00:25:31 | PASS |
| Source record | left stale | `source#gitlab` unchanged (`snapshotCapturedAt` 2026-11-18T12:33:46Z, job `B4TUDYOGDN`) | PASS |
| No lock left | | 0 RUNNING executions; control table has only `source#gitlab` | PASS |
| Confluence with no spaces | | No branch: `confluenceSpaces` empty omits it (`infra/ingestion-stack.ts:138-142,184`); the deployed ExportAll has 1 branch (gitlab) | PASS (not invoked) |

## 7. Observability

- Audit (`/rag/audit-retrieval`): read 1 record whole (trace `e68c9406`), then key fields for every test.
  Every /query request above has 1 record. Rejected records carry `outcome:"rejected"`, `status`, `note`.
- Rejected records keep `idempotencyKey:""` even when the header was sent (body checks run before the key is read, `lambda-handler.ts:171-191`). INFO.
- Query Lambda log: no ERROR and no `audit-delivery-failed` line in the window.
- X-Ray: tracing Active on Lambda and stage. Trace `1-6b077baa-0545eee00a6e26ff3356eacb` (503 pause) has 3 segments:
  API Gateway 36 ms -> Lambda -> function 16 ms. It has no DynamoDB or Bedrock subsegments. INFO.
- Alarm diff, before vs after: `ExportAllFailedExecutions`, `IngestionExportErrors`, `CapReached` -> ALARM (caused by tests).
  `KbIngestionFailureAlarm` went to ALARM at 00:29:50 and was not in the final snapshot taken before that.
  `IngestAllSourceFreshnessAlarmgitlab` was already ALARM before the tests.

## 8. Bruno (`bru` 4.2.1)

- `bru run --env dev` fails all 7 requests: `getaddrinfo ENOTFOUND replace-with-your-api-id...`. **D1.**
- `bru run --env dev --env-var baseUrl=<dev API>/`: 7 pass, 1 skipped (wrong proxy secret, mode `none`), 4/4 tests, 22/22 assertions.
  Grounded, out of corpus, identifier, missing key, feedback, console, prompt attack: PASS. 4 cap units.

## 9. UI screenshots (standalone harness, 1280x800, headless Chromium)

- `/private/tmp/claude-501/ui-shots/a-grounded-answer.png`: "How do I roll back a bad deployment?", 1 citation.
- `/private/tmp/claude-501/ui-shots/b-related-pages.png`: PAY-5009 answer, 2 citations, "Related pages: Feature Flag Register".
- `/private/tmp/claude-501/ui-shots/c-refusal.png`: "Couldn't find a grounded answer".
- `/private/tmp/claude-501/ui-shots/d-service-paused.png`: "Service paused" while the kill switch was on.

How: the API rejects the harness Origin (D6), so a scratchpad proxy on `localhost:8787` forwarded requests without
`Origin`. `.env.local` pointed `VITE_RAG_API_BASE_URL` at it. Both are removed. The citation cards show the
title with no link (D2 root cause). All 4 shots show the stale-index banner because `source#gitlab` dates from
2026-11-18, while manual KB ingestions ran on 2026-11-25 and 26.

## Defects and mismatches

| ID | Expected | Actual | Where |
| --- | --- | --- | --- |
| D1 | README: `dev` env is "the live dev endpoint" | `dev.bru` holds `https://REPLACE-WITH-YOUR-API-ID...` (D-116 removed the live URL); `bru run --env dev` fails all requests | `bruno/README.md:11`, `bruno/rag-system/environments/dev.bru:2` |
| D2 | Citation cards link to the page (D-119); a cited page is not repeated in `related` (D-160) | Citation `sourceUri` is `s3://...` (location-first), so the UI renders no link, and the `related` dedupe compares `s3://` with the https row URL, so a cited page also shows as related | `src/adapters/bedrock/knowledge-base-retrieval.ts:49-50`, `src/modules/router/router.ts:64-68`, `frontend/packages/rag-chat-core/src/answer-view.ts:70` |
| D3 | "An over-cap vector fails the whole ingestion job" (D-25, D-44) | 36 attributes: job COMPLETE, 1 doc failed, alarm fires. Metadata file > 1024 bytes: doc silently ignored, `numberOfDocumentsFailed:0`, no alarm. The 1 KB limit applies to the metadata file size; current metadata files are 508-552 bytes | `AGENTS.md:131-132`; `KbIngestionFailures` filter, `infra/constructs/s3-vectors-kb-construct.ts:212-220` |
| D4 | A restored metadata file is reindexed | Restoring by S3 version delete (older LastModified) is not detected by incremental sync; re-upload is needed | Runbook/operations note; no code line |
| D5 | Output PII masked and shown | Answer from the PII page refused by grounding (score 0.47). Offline, the masked text scores 0.89, so the cause is unverified. Next check: enable invocation logging in dev for 1 query | `rzgnr9f21sy2` v5 + `kd30soo2i20w` v2 |
| D6 | Standalone harness works against dev (`frontend/AGENTS.md`) | No `trustedOrigins` and no OPTIONS route: a browser on `localhost:5173` gets 403 `request/disallowed-origin` | `lambda-handler.ts:164`, Lambda env has no origins variable |

## State restored (read back after the tests)

| State | Change | Restored read-back |
| --- | --- | --- |
| Control `pk=pause` | created, changed, deleted | scan: only `source#gitlab` |
| Cost `pk=killswitch` | created, deleted | get-item: no item |
| Counter `count#2026-11-26` | 18 -> 40 -> 18 (conditional update) | `{"count":"18"}` read right after; final 27 after later tests |
| Exact row `jira-key#PAY-5009` | created, changed, deleted | table count 0 |
| Feedback rows | 3 created (2 tests, 1 Bruno) | get-item: none |
| S3 `security/data-classification.md.metadata.json` | flipped, then restored | ETag `30f8f59a30ba4b93fb5fa5fe73c465b3`, 527 bytes, Retrieve `deprecated:false`. New LastModified 2026-11-26T00:26:56Z |
| S3 `zz-seam-test/*` | pii.md, overcap.md (+ metadata files) | all versions deleted; 0 versions under prefix; bucket has 22 objects as before |
| KB index | 6 jobs | last job `OE1KAKWVNG` COMPLETE, 11 scanned, 0 failed |
| ExportAll | 1 execution FAILED | 0 RUNNING; no lock row |
| Local | proxy, Vite, `.env.local`, 3 `.playwright-mcp` files | stopped and removed |
