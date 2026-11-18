> **Archived 2026-11-18.** Historical record; it describes the system as it was on its date. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Production readiness plan

!!! warning "Scope: the dev-to-production path, not the destination-account trial"
    This page predates the owner-confirmed experimental-trial workstream (D-26, 2026-09-22) and the
    2026-09-23 final review. Its scorecard and checklist below do **not** cover slices P0-P8b or
    the seven defects that review found (repairs recorded as [D-27 to D-30](../decision-log.md)). The
    [project board](PROJECT-PLAN.md) is authoritative for current status; the
    [final improvements plan](plans/final-improvements-plan.md) is authoritative for trial scope.
    Do not read a go/no-go off this page alone.

Consolidates the
board (`PROJECT-PLAN.md`), the live-deploy evidence (`STEP0_CONSOLE_GATE.md`), and the quality roadmap
(`14_rag_quality_roadmap.md`) into one honest scorecard + a phased path. Read the scorecard, then the
phases. Owner-gated items are marked **[OWNER]**; the rest I can do autonomously.

## 1. Where we are (scorecard)

Legend: 🟢 done/proven · 🟡 built but not prod-hardened/proven · 🔴 not started / gap.

| Dimension | State | Note |
|---|---|---|
| Core functional path (`/query` → cited answer / honest refusal) | 🟢 | Live-verified in **dev**; smoke test green |
| Retrieval accuracy (starter golden set) | 🟢 | 7/7 retrieval categories every run |
| **Refusal reliability** | 🟢 | **R1 answerability judge shipped + live-verified** (`eval:live` 9/9, refusal deterministic 2/2 across runs); grounding-threshold calibration still pending R5 |
| Freshness + rich citations + deprecation suppression | 🟡 | Sidecar rendering (title/`modified_at`/`deprecated`) is live-proven. The **28-hour watermark contract is a separate, newer mechanism** (D-26/D-27): it is implemented and unit-proven, but no destination drill has exercised it. |
| **Multimodal / images** | ⚪ | Not built: attachment capture and BDA extraction were deleted (D-71). Text-only retrieval |
| Cost controls (cap, kill-switch, breaker) | 🟢 | Kill-switch 429 proven live; Budgets → breaker wired |
| Access control | 🟡 | Public API, IP allowlist removed (ADR-0019); **no SSO/per-user auth**; confidentiality risk accepted by the owner |
| IAM least-privilege | 🟡 | KB role tightened; deploy role still admin-broad ([OWNER] policy) |
| Observability | 🟡 | Alarms + audit + log retention built; **OpsAlerts SNS has no subscriber yet** [OWNER] |
| Evaluation harness | 🔴 | Scaffold + live runner only; **no calibrated bars / LLM-judge** → R5; gates org-wide rollout (ADR-0002) |
| IaC / deploy | 🟡 | 3 stacks synth-clean; **dev**-deployed; prod path documented (`docs/12`) and code-complete (P5), but no production account has been deployed to |
| CI/CD (prod pipeline) | 🟡 | `.gitlab-ci.yml` has real validation jobs (backend, ingestion, docs, frontend, and the isolated Backstage package - F7) plus manual, artifact-pinned `deployment:review`/`deployment:production` jobs gated on a protected variable. **Not stale-red any more, but not proven either:** the project URL is still a non-routable placeholder, so no pipeline has ever executed. A YAML file is not an enforced gate. |
| Real data / corpus | 🔴 | Sample corpus only; **real GitLab/Confluence + source-owner attestations** [OWNER] |
| Model access | 🟡 | Titan V2 + Sonnet 4.5 enabled; **Haiku 4.5 not enabled** [OWNER] (running on Sonnet) |
| Reliability / DR | 🟡 | Single-region (eu-west-1 invariant). **Recovery is now documented per table** ([runbook](../RUNBOOK.md#rollback), 2026-09-28): three of the four rebuild from a re-sync or their own TTL, so none needs point-in-time recovery - and replacing `FreshnessTable` or `CostTable` silently drops the latched withdrawal pause / kill switch, which is written up there. Documented, **not yet exercised**. |
| Cost reconciliation | 🔴 | No real bill yet (first-bill reconciliation, ADR-0006) |
| Security review | 🟡 | **Stale (2026-07-29) and partly overturned.** Its "CORS `*` (safe behind allowlist)" finding no longer holds: P1 replaced wildcard browser CORS with an explicit `allowedOrigins` input precisely because network-only admission was not sufficient. Re-run before launch. Original text: **no HIGH/MEDIUM findings.** Input validation, IP allowlist (fail-closed), CORS `*` (safe behind allowlist), S3 (BLOCK_ALL + OAC), secrets (ARNs only, fetched at runtime), UI (escaped + CSP) all confirmed clean. 3 LOW defense-in-depth items: `/feedback` `traceId` now length-bounded (fixed); `/feedback` cost guard (ADR-0009-accepted); `InvokeModel` model-ARN scoping (deferred to the live ARN-verify gate). |
| Cutover (retire legacy engine) | 🔴 | Needs the ~30-question spot check [OWNER] |

**Summary:** the engine is **functionally proven in dev**; production readiness is gated on
(1) closing the refusal/eval quality gap, (2) a prod-account bring-up with real data + ops wiring, and
(3) the cutover. Architecture-vs-AWS-best-practice assessment: see `docs/16_aws_architecture_review.md`.

## 2. Definition of "production ready" (the launch checklist)
A launch is ready when **all** of these are green:
- [ ] Deployed to the **prod account** with `env=prod` (RETAIN + termination protection).
- [ ] Generation on the **owner-approved model**; model access enabled.
- [ ] **Real, source-owner-approved** GitLab/Confluence content indexed (ADR-0010 attestations recorded).
- [ ] **Refusal is deterministic** (R1) and calibrated on the eval set (R5).
- [ ] **Eval harness** meets the per-category bars as a CI gate (ADR-0002) - the org-wide-rollout gate.
- [ ] **OpsAlerts SNS** has a real subscriber; a kill-switch drill has been run in prod.
- [ ] **Security review** run on the branch; deploy IAM least-privilege policy in place.
- [ ] **First-bill cost reconciliation** done; cap calibrated to real usage.
- [ ] **Cutover spot check** passed; legacy `RagStack` deleted (or a fresh prod account never had it).
- [ ] `pnpm run smoke` **and** `pnpm run eval:live` green against the prod endpoint.

**Additionally, for the destination-account experimental trial** (D-26; tracked on the
[project board](PROJECT-PLAN.md), not duplicated here):

- [ ] A GitLab pipeline has actually **executed** on the destination project, with the required
      jobs enforced on a protected branch - not merely configured.
- [ ] The **urgent-withdrawal pause and 28-hour staleness close** have been drilled against the
      destination tables (D-27), including a fetch-failure run that holds the watermark back.
- [ ] **Concurrent manual/scheduled sync** has been exercised and the per-source lease observed to
      skip the contended branch (D-28).
- [ ] On an **upgraded** table, exact-index rows have been observed to migrate and identifier
      queries to return matches rather than backend errors (D-29).
- [ ] The **Backstage plugin tarball installs in the real host**, with authenticated and
      logged-out proxy behavior both exercised (D-30).
- [ ] **Retention/expiry, alert delivery and restore** evidence collected (P6b).
- [ ] Owner **go/no-go** recorded for the trial.

## 3. The path (phased, prioritized)

### Phase 1 - Quality hardening (autonomous, code) - highest ROI, do first
1. **R1: deterministic pre-generation score gate + canonical refusal sentinel** - fixes the measured
   non-deterministic refusal. Needs a small **ADR-0008 amendment**. (`docs/14` R1)
2. **R3: wider `Retrieve` (top-k 20-40) + prompt-side reordering** - recovers most of the no-reranker loss.
3. **R2: native query reformulation / decomposition** - the managed multi-hop substitute.
4. Extend `pnpm run smoke` / `eval:live` to assert the new refusal determinism.

*Exit:* refusal reliable on the golden set; retrieval recall improved; green.

### Phase 2 - Evaluation & calibration (autonomous, gates rollout)
5. **R5: RAGAS-style eval** (context precision/recall, faithfulness, answer-relevancy, **abstention**) +
   an expanded golden set; wire as the CI regression gate; **calibrate R1's thresholds** here.
   This un-parks Epic E and is the ADR-0002 org-wide-rollout gate.

### Phase 3 - Production bring-up ([OWNER] + me)
6. **[OWNER]** create the prod account; enable Bedrock model access (Titan V2 + chosen Claude).
7. Deploy `RagIngestionStack` + `RagRetrievalStack` with `env=prod` (`docs/12`).
8. **[OWNER]** provide real GitLab token/repos + Confluence spaces (+ ADR-0010 attestations).
9. First real ingest; `pnpm run smoke` + `eval:live` against prod.

### Phase 4 - Ops, security, cost ([OWNER] + me)
10. **[OWNER]** subscribe a pager/email to `OpsAlerts`; run a prod kill-switch drill.
11. Run `/security-review` on the branch; add a **least-privilege deploy IAM policy** (replace admin).
12. **AWS SRA hardening** (`docs/16`, none require leaving S3 Vectors): enable **KB observability logs**,
    adopt **KMS customer-managed keys** for the corpus/KB, add **VPC endpoints / PrivateLink** for
    Bedrock + KB so service traffic leaves the public internet.
13. Wire the **prod CI/CD** deploy stage (manual-approval + `cdk diff`).
14. **First-bill reconciliation** (ADR-0006); calibrate the daily cap.

### Phase 5 - Cutover ([OWNER]-gated)
14. If the shared-account legacy `RagStack` is in play: run the **~30-question spot check**, owner go/no-go,
    flip, soak, delete `RagStack`/`ManagedKbConstruct`. (A fresh prod account skips this - it never had the legacy engine.)

### Phase 6 - Post-launch / optional (as value demands)
- ~~**R4: hierarchical chunking**~~ - **struck 2026-09-24**: AWS advises against it on an S3 vector bucket, and it consumes the 1 KB/35-key Bedrock-KB metadata budget (D-25 amendment).
- **shadcn query console** (`docs/plans/shadcn-query-console-plan.md`, S3).
- **GitLab webhook receiver** (push-triggered sync - `docs/13`); **hybrid search** only if eval proves a keyword-recall gap (leaves S3 Vectors, reopens ADR-0017).

## 4. Critical path & what I can start now
```
Phase 1 (R1 refusal fix) ─┬─► Phase 2 (eval calibration) ─► [OWNER gates rollout]
                          └─► Phase 3 (prod deploy) ⇦ needs [OWNER]: account, model access, real data
                                        └─► Phase 4 (ops/security/cost) ─► Phase 5 (cutover)
```
**I can start Phase 1 + Phase 2 immediately, autonomously** (no owner input): they are the highest-ROI
work and they close the one measured quality gap before any prod traffic. Everything in Phases 3-5 needs
an owner action (a prod account, model access, real data, or a go/no-go) as the gate.
