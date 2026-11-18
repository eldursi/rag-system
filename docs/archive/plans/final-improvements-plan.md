> **Archived 2026-11-18.** Historical record; it describes the system as it was on 2026-09-23. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Implementation plan: RAG correctness, architecture and deployment improvements

**Status (updated 2026-09-23):** the **scope** below remains authoritative and owner-confirmed. The
**implementation is no longer pending** - most slices are built and locally proven on branch
`fix/final-review-findings`. This document deliberately does not track per-slice status;
[`docs/PROJECT-PLAN.md`](../PROJECT-PLAN.md) is the live board, and
[`docs/decision-log.md`](../../decision-log.md) D-27 to D-35 records the contracts the work
established. Nothing has been deployed: no AWS call has been made, so every slice still owes its
destination evidence. Original status line: Hiba Eldursi confirmed the scope and shared understanding on 22 September 2026. Ready for principal-engineer review; implementation and destination-account verification remain pending.
**Scope:** strengthen evidence integrity, query admission, browser access, operational guarantees and repeatable deployment of the existing S3 Vectors system into a dedicated AWS account. Owner-approved first release: an optional all-employee experimental trial with GitLab and Confluence text in the destination account. Calibrated evaluation gates later promotion to endorsed general use, following the explicit ADR-0002 amendment. One engineer delivers it without a fixed deadline. Attachments/BDA and live Jira are deferred. Backstage is required at pilot launch; production deployment remains through GitLab CI. No SLA is required for this internal service. Preserve the existing application architecture unless a change closes a demonstrated gap. New retrieval engines, unrestricted corpus access, broad framework adoption and application feature expansion are outside this proposal.
**Depends on / touches:** ADR-0002/0007/0008/0009/0010/0012/0016/0017/0018; Router, AnswerPolicy, serving adapters, CostGuard, Python ingestion, exact-index contract, CDK configuration, CI and deployment documentation.
**Decision records:** ADR-0007 records accepted per-attempt counting, and ADR-0002 now permits the all-employee experimental trial before its calibrated evaluation gate (both implementation/release pending). D-26 records scope, Backstage, GitLab CI, retention, freshness and query-pause choices. A stronger targeted withdrawal design is not selected. No SSO, document ACL, region or retrieval-engine change is proposed.

## 1. Decision requested from the engineering review

Approve an evidence-based improvement sequence, the guarantees required at its release gates, and the explicitly deferred work. The principal-engineer review should settle design trade-offs and residual risk; it should not infer production readiness from a passing unit suite or a successful CloudFormation synthesis.

**Proposed direction:** retain `RagIngestionStack` and `RagRetrievalStack`, correct known behavior defects, prove the resulting contracts across production adapters, and make deployment configuration reproducible. Structural refactors are subordinate to these outcomes. Experimental access and promotion to endorsed general use are different gates under the amended ADR-0002; all-employee access is expressly permitted during the trial.

**Owner decisions already established:** S3 Vectors is the production target; regional resources remain in eu-west-1; approved employee-readable corpus only; API Gateway REST with an IP allowlist; a project-wide count cap and kill switch; project-filtered Budgets; production deployment through reviewed CI; legacy retirement only after the agreed cutover decision. This proposal does not reopen these by default.

## 2. What changed after challenging the earlier review

1. **A universal ingestion lifecycle module is not a prerequisite.** GitLab, Confluence and BDA have different source and checkpoint behavior. Fix the specific corruption/deletion defects and build shared invariant scenarios first. Extract shared implementation only where those tests reveal genuinely identical responsibilities.
2. **A query use case is not a distributed transaction.** DynamoDB admission, model inference and CloudWatch audit cannot commit atomically. A clearer orchestrator can own the failure policy, but it cannot undo paid inference after an audit failure or promise exactly-once model execution after an ambiguous timeout.
3. **Counting questions is not counting model invocations or dollars.** The application may call generation, grounding and an answerability judge, and SDK/service retries may create additional work. The cap's unit and retry behavior must be explicit. A hard dollar ceiling is not offered by the existing design.
4. **CORS response changes alone are insufficient.** Blocking an untrusted website from reading a response does not necessarily prevent it from initiating work. The handler accepts a body idempotency key and parses JSON without requiring a JSON content type. The browser control needs request rejection before work, plus correct response/preflight handling, while retaining IP enforcement.
5. **CI existence is not CI enforcement.** The local origin is GitHub; the repository contains a GitLab validation pipeline and no local GitHub workflow directory. A GitLab mirror/external pipeline might exist, but was not inspected. The production execution venue must be established, not assumed.
6. **A green test is evidence of the tested contract.** Existing tests passed while reproductions exposed behavior gaps. The new gate must exercise the production writer/reader and use-case effects, not only fake-friendly data or SDK command construction.

## 3. Evidence baseline and confidence

Baseline: commit `73a4189`, examined 22 September 2026. Existing untracked `.claude/` content was left untouched. No live AWS/source-system inspection or deployment has been performed for this review. References below are source files in this repository; line numbers are meaningful at that baseline.

| ID | Observation | Evidence and confidence | Consequence |
|---|---|---|---|
| E1 | Duplicate client key/question may receive another paid generation after reusing admission | `src/adapters/dynamo/dynamo-cost-guard.ts:126`; `src/modules/router/router.ts:194`; offline reproduction reports 3 generation calls with cap 1. Production orchestration exercised with fake Dynamo responses; AWS transaction behavior still needs an integration test. | Admission reuse permits fresh downstream executions without a new count; ADR-0007 does not fully specify result replay. |
| E2 | Text-to-no-text attachment transition can orphan old extracted content | `ingestion/attachment_extract/sync.py:132` and `:225`; offline lifecycle reproduction retains old Markdown after transition and later source deletion. | Stale Evidence can survive future successful-looking syncs. |
| E3 | Corrupt GitLab Manifest is treated as empty | `ingestion/gitlab_export/manifest.py:193`; offline reproduction leaves a removed document and its exact row. | A full rewrite cannot reconstruct deletion ownership for missing source documents. |
| E4 | Exact-index evidence and eligibility diverge from semantic evidence | `ingestion/gitlab_export/aws_adapters.py:49`; `manifest.py:60`; `src/modules/router/router.ts:54`; exact reader and semantic deprecation filter. Code-grounded observation and offline Python-writer/TypeScript-reader probe. | A title can become the answer; deprecated content remains available through Exact Match. |
| E5 | Wildcard browser origins plus network-only admission permit cross-origin reads from an admitted network | `infra/constructs/query-api-construct.ts:237`; `src/adapters/serving/lambda-handler.ts:37`. Code-grounded threat scenario, not a live penetration test. | An unrelated website opened by an employee can use the employee's network position. |
| E6 | Destination/environment settings can be omitted or reset | `infra/app.ts:199`, `infra/retrieval-stack.ts`, `scripts/deploy-dev.sh`, `scripts/deploy-web.sh:60`. | Wrong-account execution or production resources configured with development defaults. |
| E7 | Main sync and BDA extraction have independent timers | `infra/constructs/sync-workflow-construct.ts`, `attachment-extract-construct.ts`. Code-grounded overlap scenario. | No reliable ordering of source capture, extraction and final index publication. |
| E8 | Production CI is a sketch; local hosting and pipeline configuration differ | `.gitlab-ci.yml`; local `git remote -v`. Remote CI execution was not queried. | A documented manual gate may not be an enforced delivery control. |
| E10 | Disabling BDA does not disable attachment capture | `ingestion/confluence_export/sync.py:69` unconditionally lists attachments; `infra/ingestion-stack.ts:159` still creates the extraction construct. Locally verified. | A true text-only trial needs an explicit capture capability setting and safe disabled-state behavior. |
| E11 | Backstage is a frontend plugin without a verified destination host | `frontend/packages/backstage-plugin-rag/README.md`, `package.json`, `src/hooks/useRagClient.ts`; local file dependency and isolated install. | Host build, package delivery, proxy authentication and egress must be proven before trial access. |
| E9 | Runtime/account and operational capabilities need destination proof | Node.js 20 settings, `compose.ts` Jira configuration, OpsAlerts without code-defined subscribers, no corpus versioning/DynamoDB PITR configured. | Clean source boundaries alone do not make a new-account installation operable. |

The previous review ran 227 passing TypeScript tests, 115 passing Python tests, and successful CDK synthesis after a sandbox IPC rerun. One TypeScript test remained TODO. Frontend validation failed in the existing installed dependency state; the copied documentation virtual environment was broken. These are dated local results, not a clean-machine or production readiness certificate.

Offline reproduction scripts and output are saved inside this repository at `review-evidence/2026-09-22/reproductions/`; the portable bundle also contains diagrams, independent reports and historical validation logs. Before using a reproduction as an acceptance gate, bring the scenario into the appropriate author-reviewed test suite and replace assumptions about an external service with adapter integration proof where necessary.

## 4. Confirmed owner decisions

Hiba Eldursi confirmed these decisions and the completed `grill-with-docs` interview on 22 September 2026. They define the review proposal; they do not claim implementation or deployment is complete.

| Area | Confirmed decision | Consequence |
|---|---|---|
| Release and audience | Optional experimental trial available to all employees through Backstage. | Explicit ADR-0002 exception permits trial access before calibrated evaluation; present the service as experimental. |
| Initial corpus | GitLab Markdown and Confluence page text. | Attachments/BDA and live Jira remain deferred. Disable attachment capture explicitly. |
| Delivery | Hiba is the sole engineer; no fixed deadline. | One implementation slice at a time, with evidence-based acceptance. |
| Query retries | Every fresh guarded generation attempt consumes a new allowance, including retries. | Amend ADR-0007; preserve fail-closed audit; defer durable replay/coalescing. |
| Client and deployment | Backstage at trial launch; production deployments through GitLab CI. | Real-host proxy/authentication and reviewed CI deployment are release blockers. |
| Freshness | Maximum routine freshness target of 28 hours; pause all answering paths on breach. | Track verified source snapshots and fail closed on unknown/stale state. |
| Urgent withdrawal | Pause all answering paths until removal is verified and Hiba explicitly resumes. | A separate full-query control is required; the existing generation kill switch is insufficient. |
| Retention | Audit logs, operational logs and feedback all retained for one month. | Reduce audit retention, add feedback expiry/cleanup and verify retention configuration. |
| Operations | Hiba Eldursi receives alerts and performs tested manual recovery when available. | No SLA, promised recovery time or out-of-hours response commitment. |
| Later promotion | Calibrated real-query evaluation is required before endorsement for general use. | Numeric category bars and human/judge calibration are a later evaluation deliverable; the separate legacy cutover gate remains. |

The 28-hour value is an accepted operational target derived from a daily schedule plus the configured four-hour workflow limit, not a measured guarantee or contractual SLA. Failed runs and partial indexing can exceed it; the query pause enforces the agreed response to a breach. Pause cannot recall answers already delivered or promise instantaneous cancellation of in-flight responses.

### Implementation prerequisites and deferred evaluation decisions

| Branch | Remaining item | Why it is not silently assumed |
|---|---|---|
| Counted attempts | Specify ambiguous admission/model outcomes and preserve request-key wire compatibility where possible. | Engineering acceptance under the accepted ADR-0007 contract; no replay subsystem. |
| Backstage + GitLab CI | Obtain destination host/version, endpoint, egress, running CI project and account permissions. | These are environment facts, not unresolved architectural choices. No access to the destination host/account was supplied in this review. |
| Source integration | Obtain approved repos/spaces, source credentials and AWS-to-source connectivity proof. | Local configuration cannot prove a private corporate endpoint is reachable by Lambda. |
| Freshness/pause | Implement source snapshot watermarks, query admission and recovery proof. | The cost kill switch does not cover all answering paths. |
| Operating evidence | Record actual expected/load-test traffic, observed latency, backup/restore results and alert delivery. | No contractual SLA or recovery-time guarantee is required; measurements still bound the release claim. |
| Post-trial evaluation | Harvest approved real queries within the retention window, calibrate human/judge scores and agree numeric category bars. | Explicitly deferred evaluation work required before endorsed general use; not an implicit trial blocker after the owner amendment. |

**Interview closure:** shared understanding confirmed by Hiba Eldursi, including one-month feedback retention. No owner decision remains open for this trial plan. Destination facts and the explicitly deferred evaluation work remain implementation/release dependencies.

## 5. Target guarantees and architecture responsibilities

| Responsibility | Intended owner | Required guarantee |
|---|---|---|
| Parse and admit browser/HTTP requests | Serving adapter and edge configuration | Reject malformed or disallowed-origin requests before retrieval/generation/feedback writes; preserve approved non-browser integration behavior. |
| Classify, retrieve and finalize a Query | Existing application orchestration, refined only as needed | Every answering path crosses AnswerPolicy. Typed failures retain their meaning. |
| Admit guarded generation work | CostGuard contract + query orchestration | Every new paid query attempt consumes a fresh allowance. A proven replay/coalescing path may return prior or in-flight work without starting another paid attempt. |
| Ground and assess an Answer | AnswerPolicy + injected grounding/answerability adapters | Grounding failure blocks delivery; the existing answerability failure policy remains explicit and observable. |
| Record required audit | Application workflow through AuditLogPort | A model response is not successfully delivered when required audit fails. Paid work already performed is observable and is not represented as rolled back. |
| Preserve evidence ownership and deletion intent | Each ingestion workflow, with shared invariants | Corruption cannot be accepted as trustworthy empty state; checkpoints cannot forget obsolete outputs before deletion/reconciliation. |
| Produce current Exact Match Evidence | Python writer/TypeScript reader contract | Deterministic content and source eligibility have the same meaning on both sides. |
| Track completed indexing | Sync orchestration | Associate an export with the ingestion job that follows it and inspect per-document outcomes. Attaching to an unrelated existing COMPLETE job cannot establish that the latest changes were indexed. |
| Select external implementations and destination configuration | Composition roots and CDK configuration | Validated account/region/configuration enters at the edge; domain/application logic contains no destination-account identifiers. |

```mermaid
flowchart BT
  HTTP["HTTP adapter and response mapping"] --> APP["Query and sync use cases"]
  APP --> PORTS["Application-owned ports"]
  ADAPTERS["AWS and source adapters"] -->|"implement"| PORTS
  APP --> DOMAIN["Domain concepts and policies"]
  PORTS --> DOMAIN
  COMPOSE["Composition roots and validated configuration"] --> APP
  COMPOSE --> ADAPTERS
```

These are source-code dependency arrows. The two CDK stacks and the separate AWS data-flow diagram describe deployment and runtime relationships, not the dependency rule.

**Structural restraint:** preserve `RetrievalPort` and the two existing adapters through cutover. Do not reinstate GenerationPort, introduce a generic repository or ingestion framework, add an event bus, or split every policy into a class. Source-neutral invariant tests do not require one shared production workflow implementation. Standard-library hashing is not a priority abstraction seam.

**Accepted allowance definition:** a paid query attempt is an application admission unit, not a claim that precisely one billable model invocation follows. Adapter retries, the answerability judge and service-managed work must have explicit bounds and separate telemetry. A failed or timed-out execution must not receive a free rerun merely because no answer reached the caller; paid work may already have occurred. Durable replay can return a saved result, but cannot erase uncertainty after inference succeeds and before that result is persisted.

**Consistency limit:** the exact table, S3 corpus and Bedrock-managed vector index are separate projections with different update times. This proposal does not promise an atomic corpus snapshot or simultaneous visibility across those projections. Correlating indexing jobs and retaining deletion intent improves recoverability; a stronger cross-index publication guarantee would require an explicit design decision and additional machinery. A reference corpus must be frozen for a meaningful cutover comparison.

### AWS services and trial data flow

This is the intended trial topology. Dashed control paths are proposed improvements, not deployed proof. BDA, attachment capture, live Jira, the standalone CloudFront frontend and the legacy retrieval stack are outside the fresh-account trial. An existing legacy environment remains subject to its separate retirement gate.

```mermaid
flowchart TB
  EMP["Employees: voluntary experimental use"] <-->|"questions, answers, citations, feedback"| BS["Backstage page and authenticated backend proxy"]
  subgraph AWS["Destination AWS account: resources in eu-west-1"]
    API["API Gateway REST: allowlist Backstage server egress"]
    Q["Query Lambda: admission, Router, AnswerPolicy, audit"]
  CONTROL[("DynamoDB: count and kill switch — proposed pause/freshness state")]
    EXACT[("DynamoDB: exact evidence")]
    FEEDBACK[("DynamoDB: feedback")]
    AUDIT["CloudWatch Logs: audit one month"]
    GUARD["Bedrock Guardrail"]
    KB["Bedrock VECTOR Knowledge Base"]
    VECTORS[("S3 Vectors index")]
    EMBED["Bedrock Titan V2 embeddings"]
    GEN["Bedrock generation and answerability via EU inference profile"]
    TIMER["EventBridge: nightly"] --> SF["Standard Step Functions: GitLab then Confluence"]
    SF --> EXPORT["Exporter Lambdas: approved text only"]
    SEC["Secrets Manager"] -->|"source credentials"| EXPORT
    EXPORT -->|"text, metadata, manifests"| S3[("S3 corpus and ingestion state")]
    EXPORT -->|"GitLab exact records"| EXACT
    SF -->|"start indexing and inspect completion"| KB
    S3 -->|"text and metadata"| KB
    KB <--> EMBED
    KB <--> VECTORS
    KB <--> GEN
    SF -.->|"verified snapshot watermark: proposed"| CONTROL
    API -->|"query or feedback"| Q
  Q <-->|"all-query pause/freshness — counted generation attempts"| CONTROL
    Q <--> EXACT
    Q <-->|"Retrieve / RetrieveAndGenerate"| KB
    Q <-->|"answerability judge"| GEN
    Q <-->|"grounding"| GUARD
    Q --> FEEDBACK
    Q -->|"required audit before answer"| AUDIT
    Q -->|"answer/refusal/error"| API
    BUD["AWS Budgets: project scope"] -->|"delayed alert"| BNS["SNS budget topic"]
    BNS --> BREAK["Circuit-breaker Lambda"] -->|"generation kill switch"| CONTROL
    CW["CloudWatch metrics and alarms"] --> OPS["SNS operational alerts"]
    SF -.-> CW
    Q -.-> CW
  end
  BS <-->|"server-side HTTPS"| API
  SOURCES["Approved GitLab repositories and Confluence spaces"] -->|"HTTPS reads"| EXPORT
  OPS --> HIBA["Hiba Eldursi: manual operations"]
  HIBA -.->|"urgent all-query pause: proposed control"| CONTROL
```

The EU inference profile can route inference outside eu-west-1 to its allowed EU destinations; the resource-region constraint does not claim single-region inference residency. Detailed log/async-failure resources are omitted for readability. The Budget breaker disables the guarded generation lane; full-query pause is a distinct proposed control even if both reuse the existing DynamoDB control table.

### Freshness and pause contract to implement

Track each enabled source's last successfully exported **and indexed** snapshot. Measure its age conservatively from snapshot capture/start, not from document `modified_at`, indexing completion alone or an unrelated ingestion job. Old but unchanged documents are valid; a recently finished job does not establish freshness if its snapshot is old or documents failed indexing. Both GitLab and Confluence must have valid completion evidence before queries open.

At query admission, reject answering when any enabled source's verified snapshot exceeds 28 hours, its watermark is unknown, or an operator has engaged urgent pause. A failed control read must not permit an answer. Check the same policy across exact and generated paths; show a clear unavailable/refreshing message in Backstage, not an unsupported answer or a misleading content-based Refusal. Preserve diagnostic audit as applicable. Define and test propagation and the final delivery check for requests already running; do not claim recall of answers already delivered. Keep feedback available for previously delivered results.

A subsequent successful verified refresh can clear the stale condition. An urgent operator pause must remain latched until Hiba verifies withdrawal in S3, exact lookup and semantic retrieval and explicitly resumes. Preserve deletion intent across retries. Reusing the existing control table is the minimum-change candidate; do not introduce a generic workflow framework or a new distributed transaction claim.

**Retention consequence:** audit logs, operational logs and feedback share a one-month retention policy. Configure feedback expiry/cleanup explicitly and verify it; collection alone does not implement retention. Evaluation harvesting must operate within that window. Any separately retained evaluation dataset needs an explicit policy when P8b is designed; it must not silently extend raw-query retention.

### Move to a different computer and AWS account

| Step | Concrete preparation and proof |
|---|---|
| Clean checkout | Clone a fixed revision; recreate Node/Python/documentation environments from manifests and lockfiles. Do not copy `.venv`, `node_modules`, AWS credentials or generated deployment state from this machine. Run backend/Python checks and build the shared chat package before the separately installed Backstage plugin. |
| Backstage host | Record actual host/React/Backstage compatibility, package delivery method and backend proxy configuration. The plugin is private, uses `file:../rag-chat-core`, and is excluded from the main frontend workspace: a destination install must resolve/build that dependency explicitly. Use a reproducible vendored package or approved internal package release; do not assume the README's registry installation already exists. |
| Account foundation | Identify the expected destination account and bootstrap eu-west-1 under a controlled administrative procedure; establish GitLab's short-lived deployment identity and scoped trust. Record source-network reachability and actual model/profile access. These are target-account prerequisites, not inferred from this workstation's credentials. |
| Reviewed deployment | Add the currently absent GitLab deploy jobs: validate account/config, build, synthesize and display the diff; use a manual gate; deploy the same reviewed revision/configuration. Explicitly target only `RagIngestionStack` and `RagRetrievalStack`, with production retention/protection. A bare deploy of all synthesized stacks is not the runbook. |
| Fresh data/config | Populate fresh service-account secrets and approved source lists. Enable page text and disable attachment capture/extraction and Jira. Prove the Budget tag filter attributes spend, confirm alerts to Hiba, set audit/operational logs and feedback retention to one month, and verify backup/recovery and model call bounds. Keep queries paused until both sources are verified fresh. |
| End-to-end proof | In the real Backstage host, prove logged-out proxy requests are denied, approved requests succeed, direct access outside allowed egress is denied, citations/refusals/feedback work, and pause/error states render correctly. Exercise source change/delete and urgent-withdrawal scenarios. Capture manual real-question results and actual latency/load/cost observations; Hiba records trial go/no-go. |

The README's claim that page login protects the proxy is not sufficient evidence: the backend proxy's own authentication must be configured and tested. Do not configure it to pass unauthenticated requests. The RAG backend retains network-based admission and does not gain per-user/document ACLs from this integration. Allowlist the proxy's egress; office/VPN access to a diagnostic console is optional, not an automatic additional admission route.

## 6. Proposed implementation sequence

Each slice is independently reviewable. Fix a demonstrated guarantee before reorganizing its module. The owner is the sole implementing engineer, with no fixed deadline. Roles below identify responsibilities the engineer must cover or obtain from source/account owners; they do not imply a staffed backend/platform/operations team.

**Solo-engineer sequence:** settle contracts and establish CI (P0/P0b); repair browser admission, paid-attempt semantics, GitLab state integrity and exact evidence (P1/P2/P3-text/P4); make destination deployment reproducible (P5); prove sync and operational behavior in that account (P6a/P6b); then admit pilot traffic (P7). Provision integration resources earlier only when needed for a slice's evidence. Finish and validate one slice before starting the next. External account access and source approval are explicit dependencies even without a delivery deadline.

**Deferred work:** P3's attachment cleanup and P6a's BDA orchestration remain required before enabling attachments, but do not block a proven text-only pilot. P8a applies only where an existing legacy endpoint must be retired; P8b remains the gate for promotion from experimental trial to endorsed general use. Backstage is a P7 release blocker; P9 and clients beyond Backstage follow demonstrated need. This prioritization does not mark deferred defects fixed.

| Slice | Scope and principal owner role | Dependencies | Exit evidence | Rollback / containment |
|---|---|---|---|---|
| P0 — contract and evidence baseline | Backend + ingestion maintainers: bring defect reproductions into tests, verify external assumptions, settle the decision record. | Owner scope and applicable semantics. | Failure reproduced before fix; agreed contract, API/schema compatibility impact and ADR delta recorded. | No production change. |
| P0b — enforced validation | Hiba: establish GitLab CI and execute backend, Python and relevant frontend/documentation checks on reviewed revisions. | GitLab CI selected; executing project/runner and protected checks must be established. P0 scenarios enter this gate as they land. | An actual CI run reports required checks and the review workflow prevents bypass. Recorded status applies to the exact revision, not a local run copied into a ticket. | No production change. Repair the check without weakening its contract. |
| P1 — browser request controls | Backend/platform: trusted-origin request policy, matching preflight/response configuration and strict request shape. Prove Backstage proxy access and allowlist its server egress. Keep IP resource policy. | Required client topology. | Two-origin browser test from allowed egress; disallowed origin causes no paid work or feedback write; required Backstage proxy works; any deliberately enabled diagnostic client works; denied network remains denied. | Pause the affected Backstage route or roll back its compatible configuration. A diagnostic console does not satisfy the required Backstage release gate; never restore wildcard exposure. |
| P2 — paid attempt semantics | Backend: minimal CostGuard/orchestration correction under chosen retry contract. | P0 + accepted ADR-0007 amendment; enforced validation via P0b. | Duplicate/concurrent/day-rollover/kill-switch/ambiguous-failure scenarios; actual DynamoDB integration, bounded adapter retry settings and model-call counts. Test expiry/replay state only if the chosen design retains it. | Kill switch, then compatible code rollback. Apply migration/old-version checks only to state the chosen design changes; do not retain an idempotency subsystem solely to satisfy this draft. |
| P3 — Manifest and deletion integrity | P3-text: fail closed on corrupt GitLab state and implement explicit Confluence attachment-capture OFF for text-only operation. P3-attachments, deferred: preserve/delete old attachment outputs through no-text and crash transitions. | P0; P3-text gates pilot, P3-attachments gates later attachment enablement. | Text gate: corrupt-state/no-mutation and rename/delete tests; with attachment capture OFF, no list/download/binary write calls. Preserve deletion ownership if existing state has attachments. Later attachment gate: no-text, partial-delete and checkpoint/restart scenarios. Recovery procedure demonstrated. | Pause ingestion; restore/reconcile a known-good Manifest and evidence snapshot. Do not resume against untrusted empty state. |
| P4 — Exact Match contract | Ingestion + backend: deterministic answer evidence, deprecation handling and identifier semantics. | P0 + agreed deterministic answer expectation. | Shared fixture produced by Python and consumed by TypeScript; deprecated/excluded docs never returned as valid Exact Matches; realistic identifier questions return useful supported content or explicit Refusal. | Schema compatibility and complete re-index/rebuild verified before reader switch. Avoid silently treating old incomplete rows as compliant. |
| P5 — reproducible deployment | Platform: versioned validated environment configuration, expected-account guard, explicit target stack selection, runtime upgrade, reviewed CI deployment and frontend build order if required. | P0b + required Backstage/text-source scope; schedule after P1–P4 for one engineer, except prerequisites needed for their integration evidence. | Clean clone reproduces build/synth; missing/wrong account/config fails before mutation; reviewed diff and deploy use the same revision and configuration; prod retention/protection verified; secrets absent from artifacts. | Restore previous validated config/artifact. Resource replacements require explicit migration, not blind stack rollback. |
| P6a — sync completion and overlap | Ingestion + platform: establish ordering/overlap policy, source snapshot watermarks, per-document completion evidence, and a full-query pause for urgent withdrawal or >28-hour freshness. | P3-text, destination access and freshness objective. BDA orchestration deferred until attachment enablement. | Concurrent/manual/nightly runs and partial-index/timeout drills; missing/stale watermark blocks every answer path; urgent pause covers Exact Match and generated answers; fresh/delete canaries and verified resume. No unrelated job may mark the corpus fresh. | Pause affected source workflow; retain deletion intent; engage query controls if withdrawal guarantees cannot be met. |
| P6b — operational readiness | Platform + operational owner: alerts to Hiba Eldursi, tested manual recovery, billing attribution, breaker/pause drills and one-month audit/log/feedback retention, including feedback expiry/cleanup verification. No SLA or recovery-time promise. | P5, provisioned destination resources and accepted retention/recovery policy. | Confirmed subscribers and incident ownership; restore evidence; bill-tag attribution; breaker drill with in-flight/ingestion limitations recorded. | Hold pilot traffic until the operational gate passes. Restore tested snapshots/configuration rather than assume RETAIN can undo corruption. |
| P7 — destination integration and pilot | Engineer + account/source owners: provision dedicated account resources, populate fresh secrets, ingest approved text and install/integrate the Backstage plugin and proxy. | Applicable P1–P6 exits before admitting pilot traffic; account bring-up may begin earlier to obtain their integration evidence. | Target-account IAM/model/profile/network proofs; actual Backstage host build, authenticated proxy/denial tests, questions/citations/refusals, feedback and pause UX. Manual real-query smoke, experimental label and Hiba trial go/no-go. | Restore prior endpoint/configuration; keep old resources through soak. |
| P8a — cutover and legacy retirement | Product owner + platform: ADR-0017's roughly 30-question comparison, endpoint switch, soak and retirement where legacy still serves. | Target engine proof on frozen comparable content and owner cutover decision; full org-wide evaluation is not a new prerequisite. | Written owner go/no-go, endpoint rollback proof and soak evidence; separate authorization for deletion. | Revert endpoint before deletion; preserve legacy resources while rollback is required. A fresh account does not deploy legacy just to remove it. |
| P8b — evaluated general-use gate | Evaluation owner + product owner: calibrated judge over real queries, harvested regression set and observed experimental operation. | P7 + evaluation decisions. Independent of legacy-retirement sequencing. | Approved category bars and human calibration evidence, required CI regression gate and explicit trial-to-general-use go/no-go. | Keep the service experimental or pause it; a small cutover spot check cannot satisfy this gate. |
| P9 — optional structural cleanup | Maintainers: extract HTTP presentation from application orchestration only where it improves test surface; simplify stale names/comments and remove obsolete code after cutover. | Contract stabilization. | No HTTP/wire or logical-ID drift; tests survive internal reorganization; demonstrable reduction in knowledge needed by callers. | Small behavior-preserving commits. Not a pilot blocker solely for architectural aesthetics. |

P0b establishes enforced checks before implementation slices are treated as accepted. P1–P4 are release blockers for paths included in the release. Disabled capabilities must remain visibly disabled and cannot be described as ready. P5 is a blocker for production deployment. P8a and P8b preserve separate ADR gates: legacy cutover does not require adding a new full-evaluation prerequisite, and promotion to endorsed general use cannot substitute the small cutover spot check for calibrated evaluation. The all-employee experimental trial follows the explicit ADR-0002 exception.

### Failure semantics that the implementation review must cover

| Failure point | Required discussion and proposed safe behavior |
|---|---|
| Admission write outcome is ambiguous | No blind retry of paid work. Resolve whether admission committed or return a typed unavailable/indeterminate outcome according to the agreed contract. |
| Model call times out after request was sent | The service may already have performed paid work. Do not claim rollback/exactly-once. A later execution consumes a new allowance unless durable replay is proven. |
| Model succeeds, required audit fails | Preserve current delivery refusal/error behavior. Retain enough safe diagnostic correlation for operations; do not count this as an unpaid request. |
| Kill switch changes after admission | State the linearization point and treatment of already-admitted/in-flight work. The control cannot cancel all external work instantaneously. |
| Exporter crashes between object changes and Manifest checkpoint | Restart must retain or reconstruct all still-pending output mutations; repeated writes/deletes must be safe. |
| Source listing is incomplete | Do not infer deletion from an incomplete inventory. Preserve the existing complete-listing requirement and do not advance the source watermark. |
| Indexing job is COMPLETE with document failures | Report partial failure and do not mark the intended corpus generation healthy. Validate vended log/statistics behavior in the account. |
| Old content must be urgently withdrawn | Nightly deletion/re-indexing alone cannot promise immediate suppression. Latch all-query pause, verify withdrawal across the evidence projections, then explicitly resume. |

## 7. Principal trade-offs to review

| Choice | Minimum-change candidate | More complex alternative | Decision rule |
|---|---|---|---|
| Retry handling | Count each fresh paid attempt conservatively; no completed-answer replay guarantee. | Durable execution record, in-flight coalescing and completed-result replay. | Owner chose conservative counting. Durable replay is deferred; no free repeated work. |
| Ingestion consistency | Source-specific targeted repairs plus common contract scenarios. | One generic Manifest/state-machine abstraction. | Extract shared implementation after equivalent semantics are demonstrated; never erase source differences to make an abstraction fit. |
| Query structure | Preserve existing orchestration and clarify its failure policy. | Explicit application use case and separate HTTP presenter. | Structural change earns priority when it reduces duplicated policy or enables real callers, not because of folder naming. |
| Freshness | Periodic verified snapshots with all-query pause when stale or urgently withdrawn. | Per-document withdrawal while other queries continue. | Owner selected 28 hours and global pause; targeted suppression is deferred. |
| CI venue | Establish the existing GitLab deployment contract with an actual executing pipeline. | Move production to GitHub Actions with a documented workflow change. | Owner retained GitLab CI. Require short-lived credentials, account assertion and reviewed immutable deployment inputs. |
| Browser integration | Same-origin console or authenticated Backstage proxy where required. | Standalone cross-origin SPA with explicit origin controls. | Owner requires Backstage proxy integration at launch. Prove its authentication rather than infer it from the page login; no document ACLs are added to RAG. |

## 8. Release evidence package

The review should require links to an immutable revision, automated test results and target-account evidence, with timestamps and the account/region identified in controlled operational records. Do not publish tokens or confidential queries in the presentation.

- **Correctness:** regression scenarios for E1–E4 and adapter-contract evidence, including realistic data shapes and fault injection.
- **Security:** browser origin and network-denial tests; source-owner eligibility attestations; required client/proxy access checks; scoped IAM diff. Origin checks mitigate browser misuse, not malicious clients already on an admitted network.
- **Deployment:** actual CI run, clean build, exact reviewed diff, environment configuration identity, CloudFormation outputs and protection settings. A bare synth must not auto-authorize legacy/optional stacks.
- **Operations:** Hiba as operator/alert recipient, no SLA or promised recovery time, verified subscribers, measured latency/load, timeout and manual restore drills, 28-hour freshness/withdrawal controls and kill-switch limitations.
- **Quality:** manual real-query smoke before the experimental trial; calibrated evaluation before endorsed general use, separately reporting answer usefulness, citation support, refusal behavior and Exact Match quality. Temperature zero or repeated success on a tiny sample is not proof of universal deterministic correctness.
- **Cost:** query-attempt accounting, bounded work/retry behavior, actual generation/judge/embedding/BDA cost attribution and Budget coverage. Budgets remains delayed, and ingestion is not stopped by the query kill switch.
- **Rollback:** retained old endpoint/configuration and explicit rules for schema/index replacement, corpus rebuilding and legacy deletion. RETAIN is not a backup/restore strategy.

The owner accepted a 28-hour freshness target with query pause on breach, no SLA and no promised recovery time. Record measured latency/load and demonstrated restoration behavior without converting them into guarantees. Numeric calibrated-evaluation bars remain a P8b deliverable before endorsed general use, following the explicit trial exception.

## 9. Documentation and implementation hygiene

Reconcile stale readiness statements as part of the relevant slice: the earlier CORS-safe claim, count-cap claim, deprecated-evidence coverage, old pre-generation score-gate plan, first-dev-deploy status, and CI execution assumptions. Cite current code and dated evidence. Preserve historical evidence as historical rather than overwriting it with a new claim of live verification.

Use the project's existing ADRs for accepted constraints. Add/amend an ADR only for a material, surprising trade-off; record reversible implementation choices in the plan. Update glossary definitions only after the interview resolves their meaning. Keep `CONTEXT.md` a glossary, not a place for deployment procedures.

Implementation validation: narrow regression first, then `npm run check` and Python ingestion tests; frontend clean install/build/typecheck/tests for affected clients; strict MkDocs validation for document changes. Do not weaken author-owned fitness tests. Add a focused dependency-direction check if needed; the existing AWS-import prohibition does not prove all Clean Architecture dependencies.

## 10. Planning validation record

- Source and ADR review: two independent lower-cost agents completed defect revalidation and architecture challenge. Reproductions confirmed E1–E4 at the baseline. The plan incorporates separate cutover/org-wide gates, earlier CI enforcement, split ingestion/operations slices and tighter allowance semantics.
- Independent local validation: the defect reviewer passed 48 focused TypeScript tests and the complete 115-test Python ingestion suite; the architecture reviewer passed 32 focused TypeScript tests and 53 focused Python tests. These selections overlap and must not be summed as unique tests. None establishes live AWS behavior.
- Reviewer disagreement resolved by owner: conservative per-attempt counting is accepted and durable replay is deferred. The plan rejects any unconditional free retry after ambiguous paid work. Independent reports are retained at `review-evidence/2026-09-22/principal-review/`; their proposed alternatives are evidence for discussion, not accepted decisions.
- Owner interview: closed with explicit shared-understanding confirmation, including the all-employee trial exception to ADR-0002 and one-month retention for audit logs, operational logs and feedback.
- Documentation build: strict MkDocs build passed using a newly created temporary environment with the repository's declared documentation requirements. Four pre-existing broken anchor references in `docs/system/architecture.md` were corrected; validation rules were not relaxed. The broken copied `.venv-docs` was left untouched.
- Source implementation, live probes, commits and deployment: none performed by this planning task.
