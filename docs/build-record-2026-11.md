# Build record, November 2026

> Dated record of 2026-11-18 at commit `03bb0f5` (the commit pushed to `origin/main` that day). It says what was built, reviewed and proven during the architecture-review build. Later changes do not update it; read [decision-log.md](decision-log.md) and the ticket `Status:` lines for current state.

This page came from tabs 4 and 8 of the retired System Map ([D-117](decision-log.md#d-117)). The
evidence for each line is a page in this repository, a decision-log entry or a ticket. Review
reports in `.claude/reports/` are kept outside git; the decision-log entries quote their findings.

## What changed since September

The build started on 2026-11-18. The last commit before it was from 2026-09-30. In those 7 weeks
AWS and Anthropic changed several facts the design depended on. A Bedrock Managed Knowledge Base
gained a reranker, native connectors, sync scheduling and your own KMS key, which covered most gaps
on the scorecard; but it cannot use our S3 Vectors bucket, so the owner stayed on S3 Vectors for cost
([alternatives-and-cost.md](system/alternatives-and-cost.md)). Claude Sonnet 4.5 became a Legacy
model on 2026-10-08 and Bedrock refused it in dev, so the dev model became Claude Haiku 4.5 (D-45
amendment); the 5.x models answer "not available for this account" in dev. Guardrails gained a
Standard tier, which the content filters can use but the grounding filter cannot (D-99, D-106).
S3 Vectors gained hybrid search (2026-11-16) and metadata pre-filtering (2026-09-30), but not
through a Knowledge Base. The dependencies were behind: AWS SDK and CDK minor versions were upgraded
(D-59), and the tooling majors too, with TypeScript 6 instead of 7 because `typescript-eslint` does
not support 7 yet (D-66). The 2 exporters stay, because no AWS connector can feed our Knowledge Base
([managed-services review](research/managed-services-review-2026-11-18.md)).

## The build programme

- **45 tickets done** by the deploy 9 code, in `.scratch/architecture-review-2026-11/issues/`. Ticket
  65 ([D-115](decision-log.md#d-115)) made it 46 at `03bb0f5`. 3 tickets were dropped as `wontfix`
  (08, 35, 41).
- **Decisions D-45 to D-116** in [decision-log.md](decision-log.md). D-102 has no entry: tickets 31
  and 33 were documentation drafts.
- **Integration branch** `fix/final-review-findings`, merged into `main` and pushed by the owner at `03bb0f5`.

| Phase | Tickets | What changed |
|---|---|---|
| 1 Toolchain | 00a 00b 00c 00d | `CLAUDE.md` imports `AGENTS.md` (D-64); shared agent settings and a deploy hook (D-65, owner approval pending); pnpm 12 and `doctor.sh` (D-46); `deploy-dev.sh --preflight` (D-67) |
| 2 Removals and router | 37 38 11 43 45 24 20 40 50 28 | Jira tier deleted (D-47); attachments deleted (D-71); IP allowlist removed (D-48); ID hits become related links (D-53); 1 grounding check (D-49); no fail-open defaults (D-54); static stacks opt-in (D-51); answer view-model (D-60); AWS minor upgrades (D-59) |
| 3 Ingestion engine | 27 49 44 06 07 18 | 1 shared engine, 2 adapters (D-50); the engine commits the source record (D-70); Confluence to Markdown (D-62); retries and quarantine (D-61); stale projects and `partial` (D-74); change-only sync (D-77) |
| 4 Query seams | 47 48 22 09 10 52 | `AnswerGenerationPort` (D-68); 1 query outcome, 2 views (D-69); observability and the retrieval trace (D-76); a stale index answers and warns (D-75); index age in both UIs (D-78); `apiProtection` mode `none` (D-63) |
| 5 Cost and config | 01 03 05 29 00e | Tagged model profile and EU residency check at deploy (D-56); temperature 0.2, at most 800 tokens (D-57); prompt placeholders (D-58); tooling majors (D-66); the new-account guide (D-72) |
| 6 Docs and ADRs | 30 32 46 | ADR AWS facts refreshed (D-52); invariants corrected (D-73); requirements reconciled (D-79) |
| Closing docs | sweep | 28 historical docs archived (D-80); diagrams refreshed (D-81) |
| 7 After the first deploy | 04 12 19 | Monthly budget, early alerts, anomaly subscription (D-84); evaluation only through `/query` (D-83); Backstage widget and backend plugin (D-90 to D-93) |
| Review fixes | D-95 to D-98 | `secret-header` mode (ADR-0020); exporter state per scope and a time budget; breaker alarm; a failed source hands on; the exact lookup fails soft |
| Last wave | 15 16 26 51 54 56 | 2 guardrails and `guardrailTier` (D-99); Converse behind `generationPath` (D-100); withdrawn content (D-101); CI static validation (D-103); 1 env contract (D-104); review backlog (D-105); research facts (D-106) |
| Final wave | 58 59 25 65 | CDK creates the tagged model profile (D-107); audit trace names (D-108); legacy `RagStack` deleted (D-109); point-in-time recovery and a runbook row per alarm (D-115) |

## Quality passes

- **4 code-quality passes**, 1 per area: `src/` (D-86), `infra/` (D-87), `ingestion/` (D-88) and
  `frontend/` (D-89). Each area got its own navigation `AGENTS.md` (D-85).
- **Failure-mode analysis:** 104 rows in [failure-modes.md](system/failure-modes.md). Its fixes: 2
  alarms on the first event and an alert-subscription preflight (D-94), over-cap sidecars quarantined
  (D-61 amendment).
- **Documentation:** a stale-claim audit (D-82), a hygiene audit (D-110), a navigation test (D-113,
  D-114) and the AWS best-practices check ([aws-best-practices-2026-11-18.md](aws-best-practices-2026-11-18.md), D-115).

## Reviews

| Review | Findings | Outcome |
|---|---|---|
| **Opus adversarial system review** | 1 Blocker, 5 High, 10 Medium, 8 Low | B1 (10 anonymous requests close `/query` for the day): `secret-header` mode built (D-95), off in dev, ticket 55. H1 (anyone with the URL can read the corpus): accepted risk (ADR-0019). H2 withdrawn content: fixed (D-101). H3 first sync never finishes: fixed (D-96). H4 rejected requests cost money: ticket 55. H5 dead alerting: fixed (D-94, D-97). Medium and Low: most fixed, L5 declined (D-105); M8 a to c, L1 and L6 left in tickets 56 and 55. |
| **Codex review 1: the branch** | 1 Blocker, 1 High | High fixed: a delayed commit retry is refused once another run owns the lease. Blocker withdrawn after checking `boto3`; the first live `CommitSource` confirmed it. |
| **Codex review 2: the system** | 0 new Blocker, 0 new High, 2 Medium | Confirmed B1, H1 and H2. Both Medium fixed in deploy 8 (D-98): a GitLab failure no longer stops Confluence, and a broken exact-index row no longer gives 502. |
| **Codex review 3: final** | 0 Blocker, 0 High, 4 Medium, 1 Low | 1 real Medium fixed: a production reranker must be in eu-central-1 (D-111). 3 Medium are handover items not yet proven. The Low became D-112. |
| **Two-axis code review** (standards and spec, `caaf612` to HEAD) | Standards: 5 hard violations. Spec: 2 implemented wrong, plus partial items | 4 standards violations fixed, 1 left as a judgement call. The deploy hook was not executable: fixed. The rest are recorded with reasons in [D-116](decision-log.md#d-116). |

Codex also reviewed design 57 (GitLab discovery by group) twice and rejected both versions. Design 57
stays a future proposal (ticket 57).

## Live proofs in the dev account

| Deploy | Code | Result |
|---|---|---|
| 1 to 6 | (first deploy) | 6 attempts; 4 lessons, now in [deploy-dev-from-a-laptop.md](deploy-dev-from-a-laptop.md), "Deploy lessons". Proof record: [live-proof-2026-11-18.md](live-proof-2026-11-18.md). |
| 7 | `8c1de5a` | `SMOKE OK`; 26 alarms live, including the 5 new first-event alarms; exporter timeout 15 minutes. |
| 8 | `7c39c7a` | Both stacks exit 0. Verification: 10 PASS, 0 FAIL, 4 NOT PROVEN, 8 questions spent ([verification-2026-11-18.md](verification-2026-11-18.md)). The D-98 failure path ran live: a GitLab 401 led to `SyncFailed` with the lock released and the watermark kept. |
| 9 | `7345444` | Exit 0. The stack creates the tagged model profile; the hand-made one was deleted after a 1-token probe (D-107). |
| 10 | `7a09794` | Exit 0. Point-in-time recovery reads `DISABLED` on the dev tables, which is the D-115 design: it is on only in production. |

Other live checks: the Bruno collection after deploy 8 (7 passed, 1 skipped, 22 of 22 assertions);
the wizard `scripts/try-it.sh` against deploy 9 (8 PASS, 2 SKIP, 8 questions); the index mode reads
`ENHANCED` (D-106); the alert email subscription is confirmed.

Not proven yet: a real GitLab or Confluence sync; the Confluence branch after a live GitLab failure;
tagged spend in Cost Explorer (ticket 02); the stale warning after 48 hours; the breaker on a real
budget notification.

## Fresh-clone rehearsals

- **Rehearsal 1** on `8c1de5a`: all checks green from an empty folder (doctor, install, `pnpm run check`
  with 761 tests, both Python suites, docs, preflight, frontend).
- **Rehearsal 2** on `232ad05`: all green except 3 synth tests that timed out under load and passed
  alone. The per-test timeout became 20 s (`df1d754`); the full run in the clone then gave 819 passed + 1 todo.
- **2 context-free deployer rehearsals** of `DEPLOYER.md`: each guess became a fix in that page.

Last green checkpoint (checkpoint 11, commit `7a09794`): vitest 823 passed + 1 todo, the ingestion and
evaluation suites, `mkdocs build --strict`, frontend 89 / 27 and Backstage 33 / 19.

## What remains (at `03bb0f5`)

24 tickets are open. Each ticket's `Status:` line is the current record.

| Group | Tickets | Waits on |
|---|---|---|
| Measurement | 13 14 17 21 42 | The owner-reviewed golden set (13); then model choice (14), chunking (17), Converse and Rerank against RetrieveAndGenerate (21), the judge (42) |
| Follow-ups | 31 36 39 | 31 and 36 after 17; 39 the exact-ID filter |
| Cleanup and next phase | 60 61 62 | 61: the leftover engine switch and the unused `@aws-sdk/client-bedrock-agent` (owner); 62: images, the next phase |
| Review tickets | 55 56 | 55 caller fairness (owner); 56: deferred items, owner decisions M8 a to c and L1 |
| AWS best-practices follow-ups | 63 64 66 67 68 | Filed from the best-practices check (D-115) |
| Live AWS check | 02 | Tagged spend, after tag activation |
| Needs info | 23 33 | 23 only if the owner wants memory; 33 has owner placeholders in the data-flow inventory |
| Design | 57 | GitLab discovery by group: a future proposal |
| Deployer | 00f 34 | 00f: a verified dev deploy in the new account from a fresh clone; 34: production go-live |

## Owner items

1. Activate the `project` cost tag (it answered "Tag keys not found" on 2026-11-18), then ticket 02.
2. Answer the questions at the top of `DEPLOYER.md` section 2, and the `DEPLOYER-FILL` items.
3. Approve a source and give a token, for a real sync proof.
4. Review the golden-set draft: case owners, retention, judge scale and pass mark (ticket 13).
5. Decide tickets 55 (caller fairness), 57 (design) and 61 (the unused dependency).
6. Decide `secret-header` or `none` for the handover (ADR-0020).
7. Approve the agent rules in `.claude/settings.json` (D-65).
8. Decide the open review items in ticket 56 (M8 a to c, L1).
9. Check the model cost: at Haiku 4.5 list prices, about 77 USD per month at 9,000 questions; the
   Bedrock EU price is `[VERIFY]` ([alternatives-and-cost.md](system/alternatives-and-cost.md)).
10. Run the local cleanup commands the hygiene audit left, and decide its archive items.
