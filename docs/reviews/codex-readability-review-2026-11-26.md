# Codex readability review, 2026-11-26

An independent review by Codex (OpenAI), not Claude. The owner asked for it on 2026-11-26.

- **Scope:** the whole repo. **Mode:** read-only. **Effort:** medium.
- **Question:** "If I come back in a few weeks, will I understand what is happening here?"
- **Run size:** about 31,000 tokens and 4 minutes. The report has 6 findings. It does not mention `ingestion/`,
  `eval/`, `frontend/` or `tests/`. Read it as a light pass, not a full audit.
- **Edits to the report:** the absolute laptop links are now repo-relative `path:line` text. The content of the
  report is otherwise as Codex wrote it.
- **Check notes:** Claude checked each finding against the repo on 2026-11-26. See the last section.

## Report from Codex

### Summary

- The system design is understandable after the system map and architecture reference.
- Production can become publicly readable by default.
- The protected mode breaks scheduled evaluation without a deployment guard.
- Documentation status bounds are stale after D-173.
- The remaining work queue has no eligible agent ticket.

### Findings

| # | Impact | Area | file:line | Problem | Evidence | 1-line fix |
|---|---|---|---|---|---|---|
| 1 | high | aws | `infra/api-protection.ts:21` | The default API mode is public. | `none` creates no authorizer or policy, and the REST methods use `AuthorizationType.NONE` (`infra/constructs/query-api-construct.ts:513`). The committed production configuration omits `apiProtection` (`deployment/production.json:7`). AWS says GenAI endpoints need protection under its [Generative AI Lens](https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/generative-ai-lens.html). | Require `secret-header` or a real identity mode in production validation. |
| 2 | high | aws | `infra/constructs/evaluation-schedule-construct.ts:57` | `secret-header` mode makes scheduled evaluation return 403. | The runner receives only URL and audit-log settings. It sends no secret. ADR-0020 states this exact limitation (`docs/adr/0020-api-protection-modes-none-and-secret-header.md:53`). AWS calls model-quality evaluation and monitoring core concerns in its [Generative AI Lens](https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/generative-ai-lens.html). | Reject this configuration pair or give the runner authenticated access. |
| 3 | medium | readability | `docs/documentation-map.md:79` | The decision index says D-01 to D-161. | The decision log contains D-173 (`docs/decision-log.md:19`). The system map stops at D-172 (`docs/system/system-map.md:3`). | Generate or update decision bounds with each decision entry. |
| 4 | medium | readability | `AGENTS.md:15` | The ticket workflow leaves a builder without an eligible ticket. | The lowest ready ticket, 14, is blocked by 13. Ticket 13 needs owner input. The same block applies to 21 and 42. Search run: `rg '^Status:\|^Blocked by:' .scratch/architecture-review-2026-11/issues/*.md`. | Add a queue summary stating "no agent work is ready; owner input is needed." |
| 5 | medium | aws | `infra/constructs/query-api-construct.ts:328` | Lambda memory and latency settings lack production measurements. | The code selects 512 MB for startup and marks further tuning `[VERIFY]`. The dated review also records no load test (`docs/aws-best-practices-2026-11-18.md:170`). AWS recommends performance requirements and operational measurement in its [Reliability guidance](https://docs.aws.amazon.com/wellarchitected/latest/framework/reliability.html). | Set p95 latency and load targets after the first protected deployment. |
| 6 | low | fit | `docs/index.md:15` | New-owner reading starts with journeys, not deployment state or current constraints. | The path delays the system map until step 3. The system map contains the live status, cap mismatch, missing deploy proofs, and failed GitLab token (`docs/system/system-map.md:11`). | Start owners with the system map, then journeys and architecture. |

### Owner decisions Codex disagrees with

- ADR-0019 / D-48: Codex disagrees with `none` as the default. It exposes approved internal documents to anyone
  with the URL. The ADR documents this risk (`docs/adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md:18`).
  `secret-header` reduces exposure but does not authenticate users. AWS GenAI guidance includes endpoint protection
  and model-access monitoring: [Generative AI Lens](https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/generative-ai-lens.html).

### What Codex would read first in 3 weeks

1. `docs/index.md`
2. `docs/system/system-map.md`
3. `docs/system/architecture.md`
4. `CONTEXT.md`
5. `docs/decision-log.md`
6. `DEPLOYER.md`
7. `docs/RUNBOOK.md`
8. `infra/app.ts`
9. `src/compose.ts`
10. `.scratch/architecture-review-2026-11/spec.md` and its remaining tickets.

## Check notes (Claude, 2026-11-26)

| # | Result | What the repo shows |
|---|---|---|
| 1 | Confirmed, known owner decision | `none` is the default (`infra/api-protection.ts:22`, ADR-0019). `deployment/production.json` sets no `apiProtection`, so production deploys in mode `none`. No validator requires `secret-header` for production. Ticket 77 (Entra ID auth) is open, `needs-info`. |
| 2 | Confirmed, impact lower than "high" | The runner gets only `RAG_BASE_URL` and `AUDIT_LOG_GROUP` (`evaluation-schedule-construct.ts:58-61`). ADR-0020 records the 403. `infra/retrieval-stack.ts:179` reads `evalSchedule` with no mode check. `infra/deployment-config.ts` has no `evalSchedule` key, so production cannot turn it on; only a dev `--context` run can hit this. |
| 3 | Confirmed | `docs/documentation-map.md:79` says D-01 to D-161. `docs/system/system-map.md:3` says D-172. The log has D-173. |
| 4 | Confirmed | Tickets 14, 21 and 42 are `ready-for-agent`, and each is blocked by 13 (`needs-info`). No ticket is open to a builder. |
| 5 | Confirmed, already tracked | The `[VERIFY]` comment is at `query-api-construct.ts:332`. The 2026-11-18 check records no load test. |
| 6 | Partly confirmed | The **New team member** row puts the system map at step 3. The **Owner** row does not list the system map at all. |

## Owner decisions (2026-11-26, D-174)

| # | Decision |
|---|---|
| 1 | Keep mode `none`. ADR-0019 stands. |
| 2 | Leave it. ADR-0020 already records the 403. |
| 3 | Fixed. The documentation map names no upper bound. The system map says D-174. |
| 4 | Fixed. `AGENTS.md` says what to do when no ticket qualifies. The spec has a dated queue note. |
| 5 | No change. The `[VERIFY]` stays open until a load test exists. |
| 6 | Fixed. The system map is step 1 for the owner and the new team member. |

A second, deeper Codex pass (high effort) covers `ingestion/`, `eval/`, `frontend/` and `tests/`.
