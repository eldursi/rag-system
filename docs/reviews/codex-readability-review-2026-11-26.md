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

## Pass 2: `ingestion/`, `eval/`, `frontend/`, `tests/`

A second Codex run, read-only, high effort, about 9 minutes. Codex read fully: `ingestion/common`, both export
adapters, every `eval/*.py` and `eval/*.mjs` entry point and the frontend package entry points. It read partly:
frontend internals, tests, wider docs and related infra. It ran no build or test.

### Report from Codex (pass 2)

**Summary**

- No. The main reading path is usable, but security and evaluation limits need early attention.
- The exporter design is clear. Shared state permissions weaken its least-privilege claim.
- Evaluation remains a regression signal, not a release gate.
- Two documentation paths drift from deployed behavior.
- This review used static reads only. The read-only scope prohibited build and test execution.

**Findings**

| # | Impact | Area | file:line | Problem | Evidence | 1-line fix |
|---|---|---|---|---|---|---|
| 1 | high | aws | `deployment/production.json:7`; `infra/api-protection.ts:21` | Production defaults to a public, unauthenticated API. | `apiProtection` is absent, so `none` applies. The ADR confirms that anyone with the URL can read corpus answers. [AWS Security pillar](https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/sec_permissions_least_privileges.html) supports limiting access. | Require an authenticated production mode before real employee content enters the corpus. |
| 2 | medium | aws | `infra/constructs/ingestion-construct.ts:86`; `infra/constructs/confluence-ingestion-construct.ts:69` | Both exporters can read and write every source's sync state. | GitLab state is `ingestion-state/gitlab/manifest.json`; Confluence state is `ingestion-state/confluence-manifest.json`. Both roles receive `ingestion-state/*`. This conflicts with comments that say each owns its state. [AWS least privilege guidance](https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/sec_permissions_least_privileges.html) applies. | Grant each exporter only its own state object or prefix. |
| 3 | medium | aws | `eval/live-runner.mjs:105`; `infra/lambdas/eval-runner/index.ts:35`; `docs/system/data-flow-inventory.md:60` | The scheduled evaluator logs answers, citation snippets, and audit records. The data inventory omits this storage. | The runner puts answer text, snippets, and audit records into `observations`; the Lambda logs all observations. Search run: `rg -n 'eval-run\|scheduled evaluation\|EvaluationSchedule\|observations' docs`. [CloudWatch sensitive-data protection](https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/mask-sensitive-log-data.html) supports masking and controlled retention. | Store a minimal scored result, and add evaluator logs to the data inventory. |
| 4 | medium | aws | `infra/constructs/evaluation-schedule-construct.ts:6`; `eval/README.md:27` | The scheduled runner supports about 25 cases, while the documented target is 100-150. | Cases run sequentially with a 35-second request ceiling. The 15-minute Lambda limit bounds the run. [Lambda quotas](https://docs.aws.amazon.com/general/latest/gr/lambda-service.html) confirm the execution limit. | Use batch workers, or document the scheduled run as a small sample only. |
| 5 | medium | aws | `eval/AGENTS.md:3`; `.scratch/architecture-review-2026-11/issues/13-golden-set-and-bars.md:3` | The quality harness cannot prove general readiness. | Cases are starter data, bars are placeholders, and ticket 13 remains `needs-info`. This is correctly documented, but it blocks a reliable release signal. [AWS GenAI evaluation guidance](https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/genops01-bp01.html) recommends periodic evaluation with representative data. | Close ticket 13 before treating any evaluation result as release evidence. |
| 6 | low | readability/fit | `frontend/README.md:17`; `.gitlab-ci.yml:20` | Frontend setup says CI uses the standalone pnpm installer. CI uses Corepack. | The README contradicts the pipeline and decision D-168. A newcomer can install the wrong toolchain path. | Replace the installer sentence with the Corepack workflow. |
| 7 | low | readability/fit | `frontend/apps/standalone/src/App.tsx:5`; `docs/adr/0020-api-protection-modes-none-and-secret-header.md:53` | The standalone app cannot call a `secret-header` API, but its README does not say this. | It creates a client from only the base URL. ADR-0020 states direct callers get 403. Search run: `rg -n 'standalone.*secret\|secret-header.*standalone\|proxy.*standalone' frontend docs tests infra`. | State that standalone works only with a stub or `none` mode. |

**Owner decisions Codex disagrees with**

- D-48 / ADR-0019: a URL is not an access boundary. Daily caps limit cost, not disclosure.
- D-174, scheduled-evaluation clause: a configured evaluator must not silently become a 403 monitor in
  `secret-header` mode.

Codex's 10-step reading path for pass 2 adds, after the pass 1 path: `ingestion/AGENTS.md`, `common/engine.py`
and `common/protocol.py`; both exporter adapters and their constructs; `eval/AGENTS.md`, `eval/README.md`,
`live-runner.mjs` and ticket 13; `frontend/AGENTS.md` and `frontend/README.md`; `tests/AGENTS.md` and the
fitness tests.

### Check notes and owner decisions (pass 2, D-175)

| # | Check (Claude) | Owner decision |
|---|---|---|
| 1 | Same as pass 1, finding 1. | Already decided: keep mode `none` (D-174). |
| 2 | Confirmed. Both grants were `ingestion-state/*`. Each engine writes only its own `MANIFEST_KEY`. The DynamoDB lease was already per source. | Fixed: each exporter gets only its own state. Test reads the keys from the Python. |
| 3 | Confirmed. `observations` holds answer text and snippets, then the audit record; the Lambda logs all of it to `RunnerLogs` (1 month). | Inventory row added. Logging stays as it is. |
| 4 | Confirmed. The construct comment said so; `eval/README.md` did not. | Fixed: 1 line in `eval/README.md`. |
| 5 | Confirmed and already tracked as ticket 13. | No change. |
| 6 | Confirmed. `.gitlab-ci.yml` uses Corepack (D-168). | Fixed. |
| 7 | Confirmed. No frontend doc said it. | Fixed in `frontend/README.md`. |

On the D-174 disagreement: the 403 is not silent. The runner prints that a 403 is an access result, not answer
quality (`eval/live-runner.mjs:149`), and ADR-0020 records it.
