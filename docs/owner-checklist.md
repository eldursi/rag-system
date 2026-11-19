# Owner checklist

The decisions and actions that only the system owner can take, with the date each one was made.
Fill the **Decided on** and **Decision** columns; leave a row open until it is settled. The deployer
agent reads this page before it asks its own questions (`DEPLOYER.md`, section 2).

Written 2026-11-18. Items already settled that day are filled in. Sections 6 to 8 were added on 2026-11-19.

## 1. Governance of the corpus

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 1.1 | Recertification period for source-owner attestations (ADR-0010) | "Employee-readable" is checked once at onboarding; without a period it is never checked again | | |
| 1.2 | Who approves a new source in the company (a role) and where the attestation is recorded | The docs describe the mechanism (project paths, Confluence spaces); the company process does not exist yet | | |
| 1.3 | Keep the corpus text-only for this release; images are the next phase (ticket 62) | A multimodal corpus changes cost, parsing and the index (one-way door, D-22) | 2026-11-18 | Yes, text only; images next phase |

## 2. Access and security

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 2.1 | API protection mode for the company account: `none` or `secret-header` | `none`: anyone with the URL can read the corpus (ADR-0019). `secret-header`: only Backstage's backend plugin can call it (ADR-0020). Recommendation: `secret-header` | | |
| 2.2 | Token custody: who rotates the GitLab and Confluence tokens and where expiry dates are tracked | gitlab.com tokens expire after at most 365 days; the sync then fails with 401 until rotated | | |
| 2.3 | Keep Bedrock model invocation logging off | Prompts carry document text; logging them is a privacy decision, not a default | | |
| 2.4 | Who receives the Backstage proxy secret (`RAG_PROXY_SECRET`) | Needed only in `secret-header` mode; the plugin README says how it reaches Backstage | | |
| 2.6 | Service accounts for GitLab, Confluence and (later) Jira, and a company AWS account for the system, in place of the owner's personal tokens and dev account | The owner leaves at the end of 2026; tokens made on a personal account stop working when it is closed; the platform team can create the service accounts | | |
| 2.5 | Turn on account-level detection in the company account: a CloudTrail trail (a record of every AWS API call), GuardDuty (threat detection), Security Hub (a security score) and IAM Access Analyzer (finds resources shared outside the account) | The dev account has none of the 4 (best-practices check, SEC04). They cover the whole account, so the company's cloud team may already run them. Ticket 66 | | |

## 3. Privacy and data

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 3.1 | Deletion SLA for a withdrawn document | Today: gone by the next scheduled sync (03:00 or 15:00 UTC), so up to 12 hours; the runbook has the urgent pause for faster | | |
| 3.2 | Human access role for the audit log and the corpus bucket | The data-flow inventory marks it `OWNER:` | | |
| 3.3 | Model calls route within the EU geography (6 Regions through the `eu.` profile), not only eu-west-1 | Accepted for the dev account on 2026-11-18 (D-45); the company account needs the same acceptance in writing | 2026-11-18 (dev) | Accepted for dev; company: open |

## 4. Cost

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 4.1 | `dailyCap` and `monthlyBudgetUsd` for the company account | The budget must be at least `dailyCap` x 30 x 0.07 USD, or the monthly stop trips in normal use; list price is about 77 USD a month at 9,000 questions on Haiku 4.5 | | |
| 4.2 | Who activates the `project` cost-allocation tag in the company account | Only the Organizations management account can; 24 to 48 hours of lead time after the first deploy | | |
| 4.3 | Does the dev account stay deployed after the handover? | The dev stacks cost a little every month; the budget stops them at 50 USD | | |
| 4.4 | Dev keeps `dailyCap` 40 | Lets the try-it wizard and verification runs ask questions | 2026-11-18 | Yes |
| 4.5 | Delete the 30 log groups left behind by deleted dev stacks (`RagStack`, `RagDocsStack`, `RagWebStack`, old custom-resource Lambdas) | They have no retention, so they never expire; about 200 KB in total. Ticket 67 lists the commands; the owner runs them | | |

## 5. Operations

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 5.1 | Alert address for the company account (a team address or channel, not a person) and a named on-call owner for the 27 alarms | Dev alerts go to the owner's personal email (confirmed 2026-11-18); the runbook says what to do, not who | | |
| 5.2 | Who reads the feedback (👎 reports) and the refusal-rate alarm | Without a reader, quality drifts silently. Nobody is notified of a new 👎 today; ticket 71 designs an email notice to the alarm inbox, with the comment in the body (D-124, rows 6.3 to 6.6) | | |
| 5.3 | Golden set: the deployer drafts it from real questions; the owner or a domain owner reviews it | The grounding threshold stays at the provisional 0.7 until tickets 13 and 14 run on it | 2026-11-18 | Deployer drafts; owner reviews |
| 5.4 | Baseline retrieval quality on a small real corpus before opening to all teams | The exact-match index has 0 rows until a real sync completes | | |
| 5.5 | Put a real GitLab token in the dev `GitlabToken` secret, or accept the daily failure | The dev secret holds a placeholder, so each scheduled sync (03:00 and 15:00 UTC) fails with HTTP 401 and emails the failure and freshness alarms. This is expected until a real token exists (the 15:00 UTC run on 2026-11-18 showed it) | | |

## 6. Opened on 2026-11-19

Rows 6.1 to 6.6 come from D-121, D-122 and ticket 71 (its 4 questions are rows 6.3 to 6.6; D-124 answered 6.1 to 6.5, and only 6.6 stays open). Section 7 lists the design 69 v4 questions.
Section 8 lists the live checks for deploy 11 and their results (2026-11-19).

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 6.1 | Do the real GitLab project and Confluence space lists go into this public repository, or only into the copy of `deployment/production.json` that the company pipeline deploys? | The lists name internal projects and spaces. Today the public file keeps empty placeholder lists, and `DEPLOYER.md` (section 3, "Long project and space lists") tells the deployer to fill them only in the pipeline copy (D-121) | 2026-11-19 | Private: the lists stay out of the public repo, only in the pipeline copy (D-124) |
| 6.2 | Confirm the ADR-0019 amendment of 2026-11-19: in mode `none` there is no per-user session privacy | In mode `none` whoever holds a follow-up session id can continue that conversation and read its answers. Mode `secret-header` binds a session to 1 signed-in user (D-122). Ties to row 2.1 | 2026-11-19 | Confirmed (D-124) |
| 6.3 | Ticket 71, question 1: the feedback email carries no comment and no question text | The alternative (the first 80 characters of the comment) copies user text, maybe personal data, into a mailbox. Recommendation: no text | 2026-11-19 | Include the comment in the email body; question text and `sourceIp` stay out (D-124) |
| 6.4 | Ticket 71, question 2: feedback emails go to the alarm address (`OpsAlerts`) with a `source: feedback` attribute | Alternative: a separate topic and address, with a second subscription to confirm. Recommendation: reuse | 2026-11-19 | Yes, the alarm inbox (`OpsAlerts`) (D-124) |
| 6.5 | Ticket 71, question 3: do you still want SMS after email works, and is the phone in the UK or Ireland? | The country decides the sender type. A long code costs about 2 USD a month, and the default SMS spend limit is 1 USD a month. Recommendation: decide after email works | 2026-11-19 | No SMS for now (D-124) |
| 6.6 | Ticket 71, question 4: is a limit of 10 feedback emails a day right? | One 👎 may be the only signal on a quiet day, but the public endpoint can be flooded. Recommendation: 10 | | |

Ticket 71 is `.scratch/architecture-review-2026-11/issues/71-feedback-notifications.md` (design only, not built).

## 7. Design 69 v4 questions (sync at company scale)

Source: `.scratch/architecture-review-2026-11/design-69-sync-shape-c-v4.md`, section 23. Design v5.3 replaced v4 and slice 69e built it (D-133, 2026-11-19). Rows 7.5, 7.7 and 7.8 are superseded: the machine timeouts are 24 h, the lock expires after 24 h 30 min, and the old schedule rules are gone.

| # | Decision or action | Recommendation | Decided on | Decision |
|---|---|---|---|---|
| 7.1 | Interim: does the deployer's first real sync use at most 300 GitLab projects, or wait for ticket 69c? Today a first GitLab sync of about 960 projects never finishes (`docs/system/failure-modes.md` D3.10) | Yes, 300 projects: they list in about 450 s, measure real latency early and cannot loop | | |
| 7.2 | Build order: build 69a to 69d now (the cure and its gate), then 69e to 69h | Yes. Waiting leaves GitLab unindexable at company scale | | |
| 7.3 | Corpus numbers from the deployer: Markdown files per project, pages per space, the largest space, the GitLab plan, gitlab.com or self-managed | They set the batch size and the pacing | | |
| 7.4 | Dev load test: may dev index about 100 public gitlab.com projects, deleted after the proof? | Yes. Gate G1 needs it | | |
| 7.5 | Source lock 6 hours (ExportAll 90 min, IngestAll 4 h, margin 30 min; freshness alarm 20 h) | Yes | | |
| 7.6 | Add `lastRun` to the source record (changes `contracts/source-record.contract.json`) | Yes | | |
| 7.7 | Export deadline 45 minutes, was 60 (the first Confluence index takes 8 runs, not 6) | Yes | | |
| 7.8 | Remove the disabled old schedule rule from both exporters, the rule named in design v4 section 23, item 8 (needed for the deny policies) | Yes | | |
| 7.9 | A production gate in `deploy:review` | Yes | | |
| 7.10 | Serial batches per source | Yes | | |
| 7.11 | Optional: fixed machine names, so each role's trust policy can require `aws:SourceArn` | Not now; revisit if the account gains more admins | | |
| 7.12 | Still open from v2: an all-skipped run succeeds; a partial export failure fails ExportAll after it starts IngestAll | Yes to both | | |

## 8. Live checks for deploy 11 (dev account)

The code is tested, but these facts need a live deploy. Record the date, the command and its output.

| # | Check | What proves it | Checked on | Result |
|---|---|---|---|---|
| 8.1 | D-118: names are not masked | A question whose answer names a team or a person shows the name, not `{NAME}`. The input-output guardrail has a new numbered version whose description names the new fingerprint | 2026-11-19, deploy 11 | Passed. Guardrail `rzgnr9f21sy2` version 2, description names PII list `7686641a`; query Lambda uses `IO_GUARDRAIL_VERSION=2`. `apply-guardrail` (OUTPUT) on "owner is Priya Patel ... john.smith@example.com" kept both names and masked only `{EMAIL}` |
| 8.2 | D-120: a follow-up continues the conversation | Ask, then ask a follow-up ("and for production?") in the same chat. The second answer uses the first turn's context, and its audit record has a `sessionHash` equal to the first turn's and `sessionRestarted: false` | 2026-11-19, deploy 11 | Passed. Turn 2 "And what should they do first?" sent turn 1's `sessionId`, got the same id back, answered from turn 1's context; both audit records have `sessionHash` `01cea876…` and `sessionRestarted: false` |
| 8.3 | D-122: the error text of a stale session | Send a made-up well-formed id in `x-rag-session-id`, or wait past the session lifetime. Record Bedrock's error message from the audit `errorDetail`. Worked when it contains "session" and the turn answers with `sessionRestarted: true`. If not, change `SESSION_REFERENCE` (`docs/system/failure-modes.md` Q7.12) | 2026-11-19, deploy 11 | Passed, with 1 gap. A made-up UUID in `x-rag-session-id` answered 200 with a new session and `sessionRestarted: true`, so Bedrock's error matched `SESSION_REFERENCE`. Gap: the audit record has no `errorDetail` after a successful retry, so Bedrock's exact text is not recorded |
| 8.4 | D-122: Bedrock's session id looks random (UUID-like) | Read 2 returned `sessionId` values. The unkeyed `sessionHash` is safe only if the id cannot be guessed | 2026-11-19, deploy 11 | Passed. Returned ids are UUID v4 shaped (`5b22957f-17f7-423d-…`, `ba4df2bf-3ab0-4d5d-…`, `b4f143d7-ca39-4232-…`) |
| 8.5 | D-122, mode `secret-header` only: another user's token starts a new session | Send user A's `sessionId` with user B's `x-rag-user`. Worked when: status 200 and `sessionOwnerMismatch: true` in the audit record | 2026-11-19, deploy 11 | Not run: dev runs mode `none` (no proxy secret). Covered by unit tests; run in the company account in mode `secret-header` |
| 8.6 | D-121: the allowlist ships in the bundle | The exporter's environment has no `ALLOWED_PROJECTS` or `CONFLUENCE_SPACES`; the deployed code package holds `allowed-projects.json` (and `allowed-spaces.json` when Confluence is on) with the configured list; a sync reads it | 2026-11-19, deploy 11 | Passed in part. GitLab exporter env has no `ALLOWED_PROJECTS`; its package holds `allowed-projects.json` = `["meridian/handbook"]`. Confluence is off in dev. A sync run was not started |

## Already settled on 2026-11-18 (for the record)

- Engine: Bedrock Knowledge Base on S3 Vectors in eu-west-1; managed services first.
- Models are configuration; dev runs Haiku 4.5 through the CDK-created tagged profile (D-107).
- Sync: scheduled at 03:00 and 15:00 UTC, no webhooks; sources are explicit project paths and spaces.
- Design 57 (GitLab group discovery) stays a future proposal; nothing in the handover depends on it.
- The deployer agent supplies the real GitLab token and project and the Confluence space.
- SNS email subscription for dev confirmed; design decisions need a written justification (owner rule).

Related pages: `DEPLOYER.md` (the deployer's questions reuse rows 2.1, 2.2, 2.4, 4.1, 4.2, 5.1; section 3 points at rows 6.1 and 7.1),
`docs/system/data-flow-inventory.md` (rows 1.1, 3.1, 3.2), `docs/aws-best-practices-2026-11-18.md`
(the Well-Architected gaps), `docs/decision-log.md`.
