# Principal-engineer revalidation (2026-09-22)

Scope was read-only. I read `AGENTS.md`, `CLAUDE.md`, ADR-0007, ADR-0012, ADR-0017, and the relevant ingestion/retrieval code. I reran both supplied reproductions against current `main` (HEAD `73a4189`) with no AWS calls:

```text
attachment text->no-text: {"old_text_exists": true, "tombstoned": 0, ...}
after source deletion old_text_exists: true
GitLab corrupt manifest+deleted source: {"old_text_exists": true, "exact_row_exists": true, "tombstoned": 0}
{"dailyCap":1,"identicalRequests":3,"generationCalls":3,"allAllowed":true}
```

The focused TypeScript tests passed (48 tests: Router, DynamoCostGuard, S3VectorsRetrieval), and the complete ingestion suite passed (`115 tests`). The reproduction result is therefore current-code behavior, not an artifact of the saved output.

## Findings

### 1. Cost/idempotency: confirmed, with a contract qualification

`Router.routeAgentic` binds the client key to the query hash (`src/modules/router/router.ts:194-200`) and then always calls retrieval after an `allowed` result (`:204-219`). `DynamoCostGuard` writes the idempotency item and counter in one transaction (`src/adapters/dynamo/dynamo-cost-guard.ts:85-108`), but classifies an idempotency condition failure as `allowed` before checking the counter failure (`:118-133`). At `dailyCap=1`, a repeated same-key/same-query request can therefore run retrieval/generation again even when the counter is already full. The supplied reproduction's three downstream calls are a faithful exercise of those production branches.

This is a real mismatch if “idempotency” means retry/replay of one paid execution or if the daily cap is intended to bound actual model invocations. ADR-0007 explicitly chose a query-count cap and says retries must not double-count; it does not define result replay. Thus the reproduction does not prove an unbounded cap bypass for *different* queries (the Router hash binding prevents that), and it does not prove dollars or answerability calls beyond the observed retrieval fake. It proves that the current port authorizes duplicate paid work. The fake client does not model Dynamo concurrency, service-side `CancellationReasons` availability, or TTL deletion; these require adapter tests or AWS evidence.

There is a second, narrower TTL issue: the Put condition is only `attribute_not_exists(pk)` (`:91-94`). A record whose TTL epoch has passed still blocks the Put until Dynamo's asynchronous TTL deletion, but the classifier treats that as an allowed retry. The key can therefore continue to authorize the same work beyond the advertised 15-minute window.

Smallest fix recommendation: make the execution identity own reservation, in-flight coalescing, and successful-result replay. Preserve the existing atomic kill-switch/counter transaction, but return/replay a completed answer for a duplicate key+query and allow a failed execution to retry. Add an explicit active-TTL condition (`attribute_not_exists(pk) OR ttl < :now`) or an equivalent execution-record path; do not rely on Dynamo TTL deletion. If the product instead wants to count every paid invocation, remove retry allowance and change the contract, but that abandons ADR-0007's stated retry semantics.

Executable acceptance scenarios:

* With `dailyCap=1`, first request produces one retrieval/generation call; two sequential and two concurrent retries with the same key and query produce no additional downstream calls and receive the same completed answer.
* A retry after a failed downstream call is allowed once and can complete; a different query under the same client key is counted independently and is blocked at the cap.
* With an injected clock, a same-key request after the configured TTL is treated as a new execution (or explicitly rejected by the chosen contract), independent of Dynamo TTL scavenging.
* Kill-switch precedence remains intact for new executions and for replay reads, according to the documented policy.

This requires an ADR-0007 amendment (or a new decision-log entry if the owner deliberately chooses a simpler changed contract), because it changes the meaning of the single `authorizeAgenticCall` call and the retry/cap guarantee. Update FR-OPS-01/03 acceptance text with downstream-call counting.

### 2. Attachment text → terminal no-text: confirmed stale output

On `TerminalExtractionError`, `_extract_and_write` replaces the prior manifest entry with `{version, status: "no-text"}` and checkpoints (`ingestion/attachment_extract/sync.py:130-139`). The tombstone loop skips any reference present in `next_manifest` (`:222-233`), so the old `key` is neither deleted nor retained for later cleanup. A later source deletion sees only the keyless no-text entry and cannot discover the old output. The fake raises the exact `TerminalExtractionError` required by the `TextExtractor` contract (`ingestion/attachment_extract/ports.py:22-36`), so the sync defect is confirmed independently of BDA.

Limit/false-positive: the fake does not establish that a real BDA response will be classified as terminal. The adapter currently maps `ClientError`/`ValidationError` to terminal and `ServiceError`/timeout to transient (`ingestion/attachment_extract/aws_adapters.py:103-140`), and the status/output shapes remain marked `[VERIFY]`. A misclassified recoverable BDA failure could therefore produce the same stale-output path; the cleanup fix is still required for any terminal verdict.

Smallest safe fix: retain the prior output key as pending cleanup when recording no-text, and make cleanup idempotently delete that key and sidecar before dropping it. A simpler immediate delete can work only if delete failure leaves the old manifest ownership for retry; recording keyless no-text before a successful delete recreates the defect. Keep the no-text version gate so successful terminal work is not re-billed.

Executable acceptance scenarios:

* Extract v1 text, then present v2 that raises `TerminalExtractionError`; v1 body and sidecar are absent after the run, the manifest records v2 no-text plus no live output ownership, and the next v2 run makes no extractor call.
* If deletion fails during that transition, the run preserves a cleanup marker/old key, does not lose ownership, and a subsequent run removes both objects without another paid extraction.
* After the source attachment disappears, no old output remains and the manifest no longer references it.

No ADR amendment is needed: this is a direct correction to F1/tombstone and I1 behavior already stated in AGENTS/CLAUDE and the attachment module docstring. Update FR-ING-03 or its test evidence if the acceptance wording is expanded.

### 3. Corrupt GitLab manifest: confirmed stale output and exact row

`deserialize_manifest` converts JSON parse errors to an empty manifest (`ingestion/gitlab_export/manifest.py:193-204`) and skips malformed entries (`:205-214`). With an empty current source listing, `plan_sync` has no prior entries to tombstone; `run_sync` therefore leaves the S3 document and exact-index row untouched while rewriting the manifest (`ingestion/gitlab_export/sync.py:36-75`). The reproduction shows both stale artifacts. Confluence and attachment syncs fail closed, so the cross-source policy is inconsistent.

Limit/false-positive: the reproduction uses the in-memory store and a syntactically corrupt JSON blob; it does not model S3 read/visibility errors. Those are separate adapter failures. It does establish that a successfully read but corrupt control file is treated as “no prior state,” which is sufficient to lose deletion ownership. A top-level JSON list already raises later at `.get`, but malformed rows are still silently skipped.

Smallest fix: make GitLab manifest loading strict and fail closed on invalid JSON, wrong top-level shape/version, missing required fields, duplicate keys, or malformed entries. Abort before any object/index mutation or `StartIngestionJob`; retain the corrupt manifest for operator repair/replay. Reconciliation from a full S3/Dynamo scan is a larger alternative and cannot reliably recover prior exact ownership from a lost manifest.

Executable acceptance scenarios:

* Seed one document and exact identifier, replace the manifest with invalid JSON, then run an empty listing; `run_sync` raises before any `delete`, `put`, or KB trigger, and both stale artifacts remain available for repair.
* Repeat with a valid JSON object containing a malformed entry, unsupported version, or duplicate S3 key; the same fail-closed behavior occurs.
* A missing manifest on a first run remains valid and produces normal writes; only corruption is rejected.

No ADR amendment is needed if fail-closed is adopted; it aligns GitLab with existing Confluence/attachment behavior. Update the GitLab manifest tests and FR-ING-04/FR-ING-03 evidence. If the owner chooses automated reconciliation instead, record that operational trade-off in an ADR/decision log because it changes deletion authority.

### 4. Exact evidence and deprecation: confirmed cross-language inconsistency

The Python exact writer stores `doc.title or doc.path` as the row's `text` (`ingestion/gitlab_export/aws_adapters.py:40-61`). The TypeScript reader exposes that field as the exact `Passage` (`src/adapters/dynamo/dynamo-exact-lookup.ts:92-104`), and Router uses the first passage as the exact answer (`src/modules/router/router.ts:143-150`; `synthesise` at `src/modules/router/router.ts:52-55`). A live in-memory cross-adapter check returned `"Checkout API"` as the answer for `Explain /checkout` even though the source body contained the explanation. This is not a citation-pointer bug; it is weak/non-answerable exact evidence. `AnswerPolicy` skips the answerability judge for exact evidence (`src/modules/answering/answer-policy.ts:80-97`), so grounding alone can accept the title.

Deprecation is also inconsistent. GitLab sidecars emit `deprecated` from front matter (`ingestion/gitlab_export/content.py:149-166`), and S3 Vectors filters `deprecated=true` for both retrieval modes (`src/adapters/bedrock/s3-vectors-retrieval.ts:98-104`). The exact writer/reader have no deprecation field or eligibility check, so a deprecated document can retain or receive an exact row and be returned through the exact lane. A cross-language probe showed a deprecated sidecar alongside an exact row with no deprecation signal. Existing `FR-RET-07` only tests semantic adapter filtering; it does not cover ExactLookup.

Smallest fix recommendation:

* Build exact row text from the cleaned Markdown body (bounded/validated against Dynamo item size) or a deliberately selected answerable excerpt, preserving title and URL as metadata. Add a cross-language fixture so Python writer output is consumed by the TypeScript reader.
* Apply the same deprecation predicate during exact-index planning: deprecated docs should not be in `identifier_puts`, and a live→deprecated transition must emit `identifier_deletes`. This avoids a new row schema and makes the exact table contain only eligible docs. If retaining rows is required, carry a typed `deprecated` field through SourceDoc/row/Passage and have the reader omit it; that is a larger contract.

Executable acceptance scenarios:

* A GitLab document with an identifier and body text produces an exact row whose `text` contains the cleaned body; Router’s exact answer is the body evidence, with a resolvable URL citation.
* A previously live document changed to `status: deprecated` produces no exact row after sync (`identifiers_removed=1`), while a new deprecated document produces no exact row. Semantic retrieval still sends the existing deprecation filter.
* A document returning a corrupt/missing exact `text` remains a typed lookup failure, as current `DynamoExactLookup` tests require.

No ADR amendment is required if these changes implement the existing high-accuracy/citation and deprecation requirements. Update the Python/TypeScript contract docs and FR-ING-05/FR-RET-07/FR-ANS-01 acceptance evidence. An ADR is warranted only if the owner chooses a new exact-passage policy (for example, title-only snippets or retaining deprecated identifier rows).

## Overall recommendation

The two ingestion defects are confirmed implementation bugs against existing invariants and should be fixed first with strict ownership-preserving state transitions. The cost result is confirmed as duplicate downstream work under an idempotent authorization key; resolving whether that means replay or per-execution counting is the one owner-level policy choice. Exact evidence and deprecation are a confirmed writer/reader contract split; fix them with a shared fixture and exact-index eligibility tests before relying on the cutover spot check.
