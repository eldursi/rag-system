> **Superseded in part.** The current record is [D-265](../../docs/decision-log.md#d-265) and [ADR-0022](../../docs/adr/0022-queue-driven-ingestion-after-each-source-export.md) (import and index names, scheduled ownership recovery). Read those first.

# Spec: resumable per-scope export, 1 execution per source

Status: **approved** (2026-12-02): architecture, Lambda boundaries and D1. The owner review added 7 correctness
requirements (section 9); they override any rule above that they contradict. ADR-0022 is amended after the build.
**Amended 2026-12-02 (owner):** the scope Map is a Distributed Map with Standard child executions, 1 scope per child
execution and configurable concurrency (sections 2.1, 2.2, 5, 9.2, 9.7). An inline Map cannot hold 960 projects:
its 1 history grows with every scope.
Evidence: `.claude/reports/2026-12-02-sync-function-boundaries-review.md` (code, vendor docs, CloudTrail).
Tickets: `issues/01` to `issues/06`, in build order.

## 1. Goal

Each source (GitLab, Confluence) exports on its own, from lock to SQS request. The unit of work is
1 **scope** (1 GitLab project or 1 Confluence space). A scope can pause and resume across Lambda calls,
and it has its own checkpoint. Concurrency and request rates are settings, not code.

**Kept:** 1 corpus bucket with source prefixes; 1 SQS queue; 1 reusable ingestion workflow (IngestSource);
the source lock from export start to commit; the stable request identity (run name `<source>-<exportId>`);
Bedrock job reconciliation by `description`; the write order body → metadata file → checkpoint.

**Removed:** ExportAll and its outer Map; weighted batches (`plan_batches`, contract `plan` weights,
450 s budget); planning inside `acquire`; 1 checkpoint object per source; the global identifier-ownership
rule (decision D1); reserved concurrency 1 as a safety guard; the multi-action exporter and `sync_ingest`
Lambdas.

**Not in scope:** batching scopes into Map items, nested Maps or any scheduling of our own (Step Functions schedules
the child executions); an S3 item list (`ItemReader`, only when the list passes the state data cap); a shared token
bucket across workers; throughput tuning (no real credentials exist; section 6).

## 2. Architecture

### 2.1 Export: 1 definition, 1 execution per source

```mermaid
flowchart TD
  SG[Schedule: GitLab<br/>input source=gitlab] --> X
  SC[Schedule: Confluence<br/>input source=confluence] --> X
  X[ExportSource execution] --> R{Route source}
  R -- unknown --> F[Fail]
  R -- known --> C[Pass: configuration<br/>exporter ARN, scopes, concurrency, rate]
  C --> L[Acquire lock<br/>native DynamoDB PutItem, conditional]
  L -- held by another run --> SK[Skipped]
  L --> M[[Distributed Map over scopes<br/>1 Standard child execution per scope<br/>MaxConcurrency from configuration]]
  M --> CL[CleanupRemovedScopes<br/>Lambda]
  CL --> E[Evaluate completion<br/>native JSONata]
  E --> U{Usable?}
  U -- ok / incomplete --> Q[Send ingestion request<br/>native SQS SendMessage]
  U -- interrupted / failed --> RL[Release lock<br/>native DynamoDB DeleteItem, owner condition]
  M -- Map Run failed --> MD[Mark lock draining<br/>native UpdateItem, owner condition] --> DR[Wait drainWait] --> RL
  RL --> N[Notify<br/>native SNS]
  Q --> D[Done]
  Q -.-> SQS[(Shared SQS queue)]
```

- 1 state machine, `ExportSource`. 2 EventBridge Scheduler schedules start independent executions with
  input `{"source": "<name>"}`. No parent execution and no cross-source wait.
- The input carries only the source name. `Route source` is a `Choice`. Each branch is a `Pass` with that
  source's configuration, fixed at synth (D2). An unknown name fails before any lock.
- Execution names keep the form `<source>-<id>`, so the export id stays unique per source.
- Both schedules stay **disabled** while dev uses the source mock or invalid credentials.

### 2.2 1 scope: resumable loop in 1 child execution

**Child responsibility:** export 1 GitLab project or 1 Confluence space to S3. To do that, the child:

1. Checks the time and remaining attempts.
2. Invokes the exporter Lambda.
3. Checks whether the export is finished.
4. Continues, waits, or stops as appropriate.
5. Returns the outcome to the parent.

Each scope runs as its own Standard child execution of the Distributed Map: 1 item, 1 scope, its own 25,000-event
history. At most `concurrency` child executions run at once; Step Functions starts the next scope when 1 ends. There
is no batching (no `ItemBatcher`), no nested Map and no scheduling logic of our own.

```mermaid
flowchart TD
  I[Child execution: 1 scope] --> DL{Past the export deadline?}
  DL -- yes --> INC2[outcome incomplete<br/>no worker call]
  DL -- no --> W[ExportGitLabScope or ExportConfluenceScope<br/>bounded work, then checkpoint]
  W --> S{Result}
  S -- done --> OK[Item result: scope, outcome]
  S -- more --> RC{Rounds below cap?}
  RC -- yes --> DL
  RC -- no --> INC[outcome incomplete<br/>progress kept for next run]
  S -- wait n s --> WT[Wait SecondsPath<br/>durable] --> RC
  W -- Lambda timeout --> K[outcome killed]
```

- The worker stops at a safe point: before its remaining time drops under a margin, after a checkpoint.
  It returns `{status: "done" | "more" | "wait", waitSeconds?, outcome?}`.
- The item result is small: `{scope, outcome, heldBack, stale}`. Nothing else leaves the item (payload limit, section 5).
- `busy` (another live call holds the scope claim) waits 60 s and counts as 1 round.
- The export deadline (9.7) is the execution start + `exportDeadlineSeconds`: the 24 h timeout minus 1 worker
  call, 1 source wait, the cleanup rounds, the drain and 10 min. Past it a child calls no worker and ends
  `incomplete`, so the parent always ends before its timeout and releases or hands over the lock (D-258).

### 2.3 Ingestion (IngestSource), reconciliation visible

```mermaid
flowchart TD
  Q[(SQS)] --> CO[ConsumeIngestionRequest<br/>Lambda: StartExecution, fixed name]
  CO --> A[AcceptIngestionRequest<br/>Lambda: check request, take lock over]
  A --> FJ[Reconcile: ListIngestionJobs<br/>native, newest first, 1 item]
  FJ --> RJ{Newest job description<br/>equals this run?}
  RJ -- yes --> P
  RJ -- no --> ST[StartIngestionJob<br/>native, clientToken from run, description = run]
  ST -- ConflictException --> WC[Wait 300 s] --> FJ
  ST -- unknown result: timeout, 5xx --> WR[Wait 30 s] --> FJ
  ST -- refused: 4xx --> RL[Release lock, native] --> N[Notify]
  ST -- job id --> P[Wait 60 s] --> G[GetIngestionJob, native]
  G --> E{Ended?}
  E -- no --> P
  E -- COMPLETE, 0 failed, complete export --> CM[CommitIngestion<br/>Lambda: transaction]
  E -- otherwise --> RL2[Release lock, native] --> N
  CM --> H[PutMetricData heartbeat, native] --> D[Done]
```

- An uncertain start never starts a 2nd job blindly. It goes back to `Reconcile`, which finds the job by
  `description` (live evidence: a reused `clientToken` starts a new job once the first has ended).
- Only the lock holder starts jobs on its data source, so "newest job" is safe (unchanged rule).

### 2.4 S3 layout

```text
<corpus bucket>/
  gitlab/<project path>/...                 documents and metadata files (unchanged)
  confluence/<space key>/...                documents and metadata files (unchanged)
  ingestion-state/gitlab/scopes/<scope>.json       1 checkpoint per project
  ingestion-state/confluence/scopes/<scope>.json   1 checkpoint per space
```

`<scope>` is URL-encoded, so `a/b` and `a/b-2` never share a prefix. The state prefix stays outside every
indexed prefix (unchanged rule).

## 3. Design rules

### 3.1 Per-scope checkpoint

- Contents: that scope's `entries`, `held_back`, `stale`, `cursor`, and a new `continuation`
  (listing page token or next listing page, and whether listing finished).
- Read once at the start of each worker call, with its ETag.
- Every write is conditional: `If-Match: <ETag>` (or `If-None-Match: *` for the first write). A failed
  condition raises `CheckpointConflict`; the worker writes nothing more. This replaces reserved
  concurrency 1 as the guard against 2 calls on 1 scope.
- Write order is unchanged: bodies, metadata files, exact rows, removals, then the checkpoint. A crash
  leaves the old checkpoint, so the next call rewrites the pair (interrupted-write recovery).
- The cursor moves only when the scope finished listing and nothing is pending (unchanged rule).
- Deletion detection stays per scope: a stored entry not seen in a **finished** listing gets a removal
  marker. A paused listing marks nothing removed.
- **How `continuation` is built (2026-12-02).** The listing is saved in its own object,
  `ingestion-state/<source>/listings/<scope>.json`, not in the checkpoint: it holds every listed file, so it is
  written only when a call pauses (time margin or a long `Retry-After`), never at each checkpoint. A GitLab tree walk
  saves the HEAD commit, the next page and the files so far; the tree of a commit never changes, so the page number
  resumes it exactly. A Confluence listing saves the space id, the next cursor URL and the pages so far; the
  `deprecated` labels are read once the pages are complete. A finished listing is reused by every later call of the
  scope and deleted when the scope is done; cleanup deletes it with a removed scope's checkpoint. A GitLab compare
  (at most 500 paths) has no blob ids, so a call cannot skip the paths an earlier call saved: when a compare-based
  call pauses, the next call walks the tree at the same commit, which skips every saved blob. Each listing page is
  requested once per scope run.

### 3.2 Removed scopes

`CleanupRemovedScopes` lists `ingestion-state/<source>/scopes/`. For each checkpoint whose scope is not in
the allowlist, it deletes that scope's documents, metadata files and exact rows (from the entries), then the
checkpoint. It reads only checkpoints of unapproved scopes, so it cannot touch an approved scope. It runs
after the Map, under the lock, before the request is sent. A failure makes the export `failed`.

### 3.3 Identifier ownership (decision D1, approved 2026-12-02)

Today an identifier (`jira-key`, `feature-flag`, `route`, `service-repo`) is indexed only when exactly 1
document in the whole source claims it (`engine.py` `_plan_identifiers`). That check needs every scope's
entries, so it blocks per-scope checkpoints.

- **Why the rule existed:** exact rows once held evidence text. Since D-209 a row holds only a title and a
  link, and the reader uses rows only for `related` links (`src/modules/router/classifier.ts:2`).
- **Namespaced identifiers** (`<scope>#<kind>#<value>` as the key) do **not** work for lookup. A question
  says "FLAG-X", not the project, so the reader would not know which key to read.
- **Recommended:** keep the identifier as the partition key and add the document key as the sort key:
  `pk = <kind>#<value>`, `sk = <document key>`. Each document writes and deletes only its own rows. No
  scope reads another scope, and no new DynamoDB state is added.
- **Retrieval impact:** `DynamoExactLookup` changes from `BatchGet` to 1 `Query` per identifier (at most 4).
  It returns up to 3 links per identifier, in key order. 2 projects with the same identifier give 2 links
  instead of none. The table key changes, so the table is replaced (greenfield; the next sync refills it).
- Removed: `claimed`, `reclaimable_keys`, the conflict count.

### 3.4 Rates and `Retry-After`

- Per-source settings in `deployment/production.json` context and dev defaults:
  `requestsPerMinute` (GitLab **200**, Confluence **300**, both provisional and unmeasured), `concurrency`
  (default **1**, maximum 40), `maxRoundsPerScope` (default 8), `maxWaitSeconds` (default 3,600).
- Each worker paces at `requestsPerMinute / concurrency`. No shared limiter.
- `Retry-After` in seconds or HTTP-date form. A wait that fits the call's remaining time minus the margin
  is slept in the Lambda. A longer wait saves progress and returns `{status: "wait", waitSeconds}`.
  Step Functions waits. A wait over `maxWaitSeconds` ends the scope `incomplete`.
- Log `RateLimit-Remaining` and `X-RateLimit-Remaining` with `RAG_INGEST_SCOPE_DONE`, for later tuning.

### 3.5 Ownership

- Lock acquire and release are native conditional writes (owner `export#<execution name>`). The conditions
  are the current ones (`_ACQUIRE_CONDITION`, `_RELEASE_CONDITION` in `ingestion/common/lock.py`).
- Each worker checks the lock owner before its first write and at each checkpoint (unchanged
  `assert_owner`). Checkpoint conditions guard against duplicate calls on 1 scope.
- Release never trusts a Map result alone (section 9.2): an error path marks the lock `draining`, then waits
  `drainWait` before it releases. Every owner check (worker, cleanup) refuses a draining lock.
  A stopped or timed-out execution keeps the lock until it expires (unchanged `SOURCE_LOCK`).
- Reserved concurrency of each exporter = its `concurrency`, as a cost cap only.

### 3.6 Source completion

**D-74 approved as a narrow exception (owner, 2026-12-02; D-261).** 1 or more stale (unreadable) scopes give `ok`
with `partial = true` only when every other scope completed. The rows below apply in this order:

| Scope outcomes | Source outcome | Request sent |
|---|---|---|
| any `killed`, or an approved scope still claimed after the Map (`cleanup.unrepaired` > 0) | `interrupted` | no; lock released |
| cleanup failed, or any item error | `failed` | no; lock released, email |
| every scope stale (the source is unreadable) | `failed` | no; lock released, email |
| any `incomplete` (unread, round cap, deadline, long wait, pending continuation) or cleanup at its round cap | `incomplete` | yes; freshness does not move (D-27) |
| every other scope `complete`, 1 or more stale, cleanup done | `ok`, commit `partial = true` | yes; freshness moves, `index.partial` and the `StaleProjects-<source>` alarm show it |
| all `complete`, cleanup done | `ok` | yes |

- **Torn pairs are never indexed.** A crashed call can leave a body without its metadata file under a claim.
  `CleanupRemovedScopes` counts the approved scopes still claimed after the Map; any such scope makes the export
  `interrupted`, so no request is sent until the next call of that scope repairs it (9.1.3).
- **Access revocation.** The authorisation model is the allowlist and the content owner's written attestation
  (ADR-0010); the export token's read access is not an authorisation signal. A stale scope keeps its documents in the
  index, readable by every employee, until an Owner acts. A stale reason with HTTP 401, 403 or 404 may be a
  revocation: the Owner asks the content owner. If the scope is no longer employee-readable, the Owner removes it
  from the allowlist and deploys (cleanup then deletes its documents, rows and checkpoint, and the next ingestion
  job removes its vectors), or uses the urgent page removal procedure first. Nothing removes a stale scope
  automatically: an outage and a revocation give the same answer, and deleting on an outage would empty the index.

## 4. Lambdas

| Lambda | Single purpose | Permissions |
|---|---|---|
| `ExportGitLabScope` | export a bounded part of 1 project | own S3 prefixes, own state prefix, exact table, own secret, read own lock |
| `ExportConfluenceScope` | export a bounded part of 1 space | own S3 prefixes, own state prefix, own secret, read own lock |
| `CleanupRemovedScopes` (1 per source, same code) | remove unapproved scopes | own S3 prefixes, own state prefix, exact table delete (GitLab) |
| `ConsumeIngestionRequest` (today `sync_consumer`) | start IngestSource from SQS | `StartExecution`, `DescribeExecution` |
| `AcceptIngestionRequest` | check the request, take the lock over | DynamoDB `PutItem` on lock keys |
| `CommitIngestion` | record the last complete sync and release, in 1 transaction | DynamoDB on lock and `source#` keys |

Native: lock acquire and release, routing, completion, SQS send, SNS, ListIngestionJobs,
StartIngestionJob, GetIngestionJob, PutMetricData. Each Lambda package holds only its own code and
`common/`.

## 5. Step Functions limits (external)

| Limit | Value (AWS) | How the design stays inside it |
|---|---|---|
| Payload per state | 256 KiB | The parent holds the scope list and 1 result per scope (`{scope, outcome, heldBack, stale}`). Synth refuses a list whose conservative estimate passes 200,000 bytes. The estimate includes JSON-encoded names twice, large counts and fixed workflow data. Longer lists need an S3 item list (`ItemReader`, new ticket). |
| Execution history | 25,000 events, per execution | Each scope is its own child execution: bound = fixed + `maxRoundsPerScope` × events per round. The parent: fixed + cleanup rounds × events per round. Neither grows with the scope count. Synth fails when either passes 20,000 (F16). |
| Distributed Map concurrency | 10,000 child executions | `concurrency` ≤ 40, checked at synth (the workers share the source rate, so more gives nothing). |
| Execution duration | 1 year (Standard) | Timeout stays 24 h. The export deadline ends every child before it (2.2), so no execution reaches the timeout with the lock held. |

Events per round are measured from a mock run, not assumed. [VERIFY] Until then the bound uses 30, an over-estimate.

The machine role may start, describe and stop only its own child executions (Distributed Map IAM). `SyncNoRedrive`
also denies redrive of the child executions (`<machine>/*`).

## 6. Throughput

No real credentials exist and the GitLab plan is not confirmed. No throughput is claimed. Correctness is
proved with the source mock. The mock gains 2 switches: answer 429 with `Retry-After`, and add latency.
Tuning waits for 1 real-size run with real tokens.

## 7. Failure scenarios

| # | Scenario | Expected result |
|---|---|---|
| F1 | GitLab fails; Confluence runs | Confluence sends its request on time; GitLab releases and emails |
| F2 | 1 scope's worker crashes after a body write, before its checkpoint | Item `killed`; source `interrupted`; next run rewrites the pair |
| F3 | 2 calls on 1 scope at once (retried invoke) | 1 checkpoint write fails `CheckpointConflict`; no lost update |
| F4 | Scope too large for 1 call | Loops `more` until `done`, or reaches the round cap → `incomplete`, resumes next run |
| F5 | Vendor sends 429 with `Retry-After: 900` | Progress saved; `Wait` 900 s; resume |
| F6 | `Retry-After` over `maxWaitSeconds` | Scope `incomplete`; source sends a request; freshness does not move |
| F7 | A project leaves the allowlist | Cleanup removes its documents, rows and checkpoint; approved scopes untouched |
| F8 | Cleanup fails | Source `failed`; no request; lock released; email |
| F9 | Paused listing | No removal markers until the listing finishes |
| F10 | Lock held by another run | Execution `Skipped`; no writes |
| F11 | Schedule sends an unknown source | `Fail` before any lock |
| F12 | `StartIngestionJob` answer lost | `Reconcile` finds the job by `description`; no 2nd job |
| F13 | Knowledge Base busy | `ConflictException` → wait 300 s → reconcile → start |
| F14 | Replay of an old request after a newer export | `AcceptIngestionRequest` refuses (`LockLost`); freshness unchanged |
| F15 | 2 projects declare the same identifier | 2 rows; lookup returns 2 links |
| F16 | Rounds too many for 1 child history, or a scope list too large for the state data | Synth fails with the computed bound |
| F17 | 960 projects at concurrency 5 | 1 child execution per project, at most 5 at once; 1 request |
| F18 | A Map Run fails while other child executions run | Lock marked `draining`; their next owner check fails; drain, release, email |
| F20 | 1 scope stale, another incomplete (round cap, deadline, wait) or cleanup unfinished | `incomplete`; freshness does not move |
| F21 | A scope still claimed after the Map (a torn pair from an earlier crash) | `interrupted`; no request until a call repairs it |
| F22 | A scope unreadable after access revocation | stale; documents kept; Owner removes it from the allowlist (3.6) |
| F19 | The export passes its deadline | Remaining scopes end `incomplete` without a worker call; the request is sent; progress resumes next run |

## 8. Acceptance criteria

1. GitLab and Confluence run as separate executions of `ExportSource`. Each sends its own request without
   waiting for the other (F1, mock run).
2. 1 checkpoint per scope with conditional writes. F2, F3, F7 and F9 pass as unit tests.
3. A scope larger than 1 call completes over several calls (F4, mock with a large scope).
4. `Retry-After` waits durably (F5, F6, mock 429).
5. `concurrency` 1, 3 and 5 give the same corpus, checkpoints and exact rows as concurrency 1 (mock). 960 projects
   at concurrency 5 synthesize and run 1 child execution per project (F17).
6. IngestSource shows reconciliation as states. F12, F13 and F14 pass.
7. No `plan_batches`, no contract weights, no multi-action exporter, no `sync_ingest`.
8. The per-child history, state data, deadline and concurrency synth checks exist (F16).
9. Green checkpoint, `zensical build --strict`, dev deploy with the mock, schedules disabled.
10. ADR-0022 amended and a decision-log entry, after approval.

## 9. Correctness requirements (owner review, 2026-12-02)

These are implementation rules, not a redesign. Each names the ticket that builds and tests it.

### 9.1 Overlapping invocations on 1 scope (ticket 03)

The checkpoint `If-Match` runs after the body, metadata, exact-row and removal writes, so a conflict
there cannot undo them. Worse, a stale writer can overwrite a newer body after the newer checkpoint
recorded its SHA, and the SHA gate then never repairs it. So the guard moves in front of the writes:

1. **Claim before the first write.** The worker writes the checkpoint with a `claim`
   `{invocation, expiresAt}` (`If-Match` on the ETag it read). `expiresAt` = now + the remaining Lambda
   time + 60 s. A claim held by another invocation that has not expired: the worker writes nothing and
   returns `busy`.
2. **Write under the claim.** Every later checkpoint write is `If-Match` on the worker's own last ETag.
   A conflict raises `CheckpointConflict` and the worker stops writing.
3. **An expired claim means a crashed writer.** Lambda stops every invocation at its timeout, so after
   `expiresAt` the old writer cannot write. The next claimant runs a repair pass: it rewrites every pair
   the old claim listed as `inFlight` (the keys of its current step), without the SHA gate.
4. Clear the claim in the final checkpoint write of the call.

Tests: 2 workers on 1 scope with interleaved steps (claim race, live claim, expired claim with a torn
pair, conflict mid-step). After each, every stored pair matches the winning checkpoint.

### 9.2 Lock release after a failed Map; lock during ingestion (tickets 01, 05, 06)

- A Map Run that fails may still run child executions ("Step Functions may continue to run child workflows in a
  Map Run even after the tolerated failure threshold is exceeded, but before the Map Run fails", AWS docs), and they
  may start new worker calls. So every error path that can leave an exporter call running first goes through
  `MarkDraining`: a native `UpdateItem` sets `draining = true` on the lock, on the owner condition. Every owner check
  refuses a draining lock, so no new call writes. Then `DrainBeforeRelease`, a `Wait` of `drainWait` = exporter
  Lambda timeout + 60 s, outlasts the calls already past their check, before the native release. Only a path where every
  call has returned (the usable path, or `Skipped`) releases or hands over at once.
- A Task timeout (960 s) longer than the Lambda timeout (900 s) still proves that 1 call ended. The
  drain covers the other items of the Map.
- IngestSource renews the lock at every poll: a native `UpdateItem` sets `lockExpiresAt` = now +
  `SOURCE_LOCK`, on the condition that it still owns the lock. A failed condition ends the run
  `LockLost` (no commit). So the lock cannot lapse while an ingestion job runs and IngestSource watches it.
- If IngestSource stops while a job runs, the lock lapses 1 `SOURCE_LOCK` after the last renewal. The next
  IngestSource reconciles active jobs first (9.3), so it never starts a 2nd job beside it.

### 9.3 Reconciliation: fresh start versus unresolved start (ticket 06)

- The execution keeps `startAttempts` in its state. 0 means a fresh start; more means an earlier
  `StartIngestionJob` of this run had an unknown result.
- **Fresh start:** list the data source's jobs with status `STARTING`, `IN_PROGRESS` or `STOPPING`. Any job
  → wait `capacityWait` and list again (another run's job; never start beside it). None → list the
  recent jobs and match `description` = run name (a replayed execution). A match → adopt it. No match
  → start.
- **Unresolved start:** list every job started since `requestedAt` (all pages), and match `description`.
  A match → adopt it. No match → wait 30 s and list again, at most `unresolvedChecks` (default 10)
  times. Still no match → notify `StartUnresolved` and **keep the lock**. It never starts a 2nd time on an
  unknown result.
- **Amended 2026-12-02 (owner review):** the machine does not release after an unresolved start. The Bedrock API
  documents idempotency through `clientToken` and paginated job listing, but neither proves that 10 empty searches mean
  the ambiguous request was never accepted, and a reused `clientToken` started a 2nd job once the 1st had ended (live
  evidence, ADR-0022). An Owner releases the lock by hand after the job checks: `docs/RUNBOOK.md`, "Recover an
  unresolved ingestion start" (pinned by `tests/ingest-source-construct.test.ts`). No recovery automation.

### 9.4 Bedrock error classes (ticket 06)

| Error | Meaning | Action |
|---|---|---|
| `ThrottlingException` | refused, not run | retry with backoff and jitter, then reconcile |
| `ServiceQuotaExceededException`, `ConflictException` | the KB or account is busy | wait `capacityWait`, then reconcile |
| timeout, `InternalServerException`, 5xx | unknown result | unresolved start (9.3) |
| `ValidationException`, `AccessDeniedException`, `ResourceNotFoundException` | permanent | release, notify |

The Step Functions error names are `BedrockAgent.<name>`. [VERIFY] each one against a dev run.

### 9.5 CleanupRemovedScopes: bounded, retry-safe, resumable (ticket 03)

- 1 call handles at most `cleanupBatch` (default 500) entries, or stops at the time margin.
- Per entry: delete the exact rows, the metadata file, then the body. Each delete succeeds when the
  object or row is already gone, so a retry is safe.
- After each batch it writes the checkpoint without the deleted entries (`If-Match`). The checkpoint
  object goes last, when no entry is left. A crash repeats at most 1 batch of idempotent deletes.
- It returns `more` or `done`. The execution loops it, up to `maxCleanupRounds`. At the cap the source
  outcome is `incomplete`; the next run continues from the smaller checkpoint. An error is `failed`.

### 9.6 Handoff failures (tickets 01, 06)

| Case | Rule | Test |
|---|---|---|
| `SendMessage` result unknown (timeout, 5xx) | Retry the same body (same `requestedAt`). After the retries: release, notify. No drain: the Map has returned, so no exporter call runs. A message that did arrive is then refused at `AcceptIngestionRequest` (owner condition), so no ingestion runs on a released lock. | simulator path + `test_accept_ingestion_request` takeover refusal |
| Workflow fails after the consumer acknowledged the message | IngestSource releases the lock (owner condition) and notifies. The next scheduled export repeats the work; nothing replays the message. | simulator |
| `StartExecution` result unknown in the consumer | The consumer fails, SQS redelivers, the fixed run name returns `ExecutionAlreadyExists`, which counts as success. | `test_sync_consumer` |
| Commit answer lost | The retry finds its own `jobId` on the last complete sync, with the lock gone or still its own, and succeeds without writing. | `test_source_lock` |
| Heartbeat `PutMetricData` fails | Retry 3 times. Then notify `HeartbeatFailed` and fail the execution. The commit stands; the freshness alarm can fire later, and the email explains it. | simulator |

### 9.7 Execution history and progress across runs (tickets 04, 05)

- The synth bound counts the worst case, not the happy path:
  `fixed + Σ scopes × maxRoundsPerScope × (eventsPerRound + eventsPerRetry × retriesPerRound)
  + cleanup rounds + waits`. `eventsPerRound` and `eventsPerRetry` come from a recorded mock history.
- The time bound is the export deadline (2.2), not a worst-case product of scopes and rounds: with 960 scopes that
  product passes 24 h at any concurrency. Synth checks that the deadline leaves at least 1 h for the scopes.
- Progress: a scope that reaches the round cap keeps its continuation, and the next run starts from it.
  A test runs 3 executions over 1 scope that needs 2.5 executions of rounds, and checks that it completes
  in the 3rd with the same corpus as one long run.
