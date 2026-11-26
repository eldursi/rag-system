# Owner checklist

The open decisions and actions that only the system owner can take.
Fill the **Decided on** and **Decision** columns. When a row is settled, record it in
`docs/decision-log.md` and delete the row.

## 1. Governance of the corpus

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 1.1 | Recertification period for source-owner attestations (ADR-0010) | "Employee-readable" is checked once at onboarding; without a period it is never checked again | | |
| 1.2 | Who approves a new source in the company (a role) and where the attestation is recorded | The docs describe the mechanism (project paths, Confluence spaces); the company process does not exist yet | | |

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
| 3.1 | Deletion SLA for a withdrawn document | Today: gone by the next scheduled sync (03:00 or 12:00 UTC), so up to 15 hours; the runbook has the urgent pause for faster | | |
| 3.2 | Human access role for the audit log and the corpus bucket | The data-flow inventory marks it `OWNER:` | | |
| 3.3 | Model calls route within the EU geography (6 Regions through the `eu.` profile), not only eu-west-1, in the company account | Accepted for the dev account (D-45); the company account needs the same acceptance in writing | | |

## 4. Cost

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 4.1 | `dailyCap` and `monthlyBudgetUsd` for the company account | The budget must be at least `dailyCap` x 30 x 0.07 USD, or the monthly stop trips in normal use; list price is about 77 USD a month at 9,000 questions on Haiku 4.5 | | |
| 4.2 | Who activates the `project` cost-allocation tag in the company account | Only the Organizations management account can; 24 to 48 hours of lead time after the first deploy. Active in the dev account since 2026-11-25 | | |
| 4.3 | Does the dev account stay deployed after the handover? | The dev stacks cost a little every month; the budget stops them at 50 USD | | |
| 4.5 | Delete the 30 log groups left behind by deleted dev stacks (`RagStack`, `RagDocsStack`, `RagWebStack`, old custom-resource Lambdas) | They have no retention, so they never expire; about 200 KB in total. Ticket 67 lists the commands; the owner runs them | | |

## 5. Operations

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 5.1 | Alert address for the company account (a team address or channel, not a person) and a named on-call owner for the 31 alarms | Dev alerts go to the owner's personal email (confirmed 2026-11-18); the runbook says what to do, not who | | |
| 5.2 | Who reads the feedback (👎 reports) and the refusal-rate alarm | Without a reader, quality drifts silently. A new 👎 emails the alarm inbox, with the category and comment in the body, at most 25 a day (ticket 71, D-124) | | |
| 5.4 | Baseline retrieval quality on a small real corpus before opening to all teams | The exact-match index has 0 rows until a real sync completes | | |
| 5.5 | Put a real GitLab token in the dev `GitlabToken` secret, or accept the daily failure | The dev secret holds a placeholder, so each scheduled sync (03:00 and 12:00 UTC) fails with HTTP 401 and emails the failure and freshness alarms. This is expected until a real token exists (the afternoon run on 2026-11-18, under the old schedule, showed it). On 2026-11-25 the dev corpus was still empty because of the 401 | | |

## 6. Feedback notifications (ticket 71)

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 6.6 | Ticket 71, question 4: is a limit of 10 feedback emails a day right? | One 👎 may be the only signal on a quiet day, but the public endpoint can be flooded. Recommendation: 10 | 2026-11-26 | 25 a day (`FEEDBACK_NOTIFY_DAILY_MAX`) |

Ticket 71 is `.scratch/architecture-review-2026-11/issues/71-feedback-notifications.md` (built; not yet deployed).

## 7. Sync at company scale

The sync design: `.scratch/architecture-review-2026-11/design-69-sync-shape-c-v5.md` (built, D-133).

| # | Decision or action | Recommendation | Decided on | Decision |
|---|---|---|---|---|
| 7.3 | Corpus numbers from the deployer: Markdown files per project, pages per space, the largest space, the GitLab plan, gitlab.com or self-managed | They set the batch size and the pacing | | |
| 7.11 | Optional: fixed machine names, so each role's trust policy can require `aws:SourceArn` | Not now; revisit if the account gains more admins | | |

## 8. Live checks still open

The code is tested, but these facts need a live deploy. Record the date, the command and its output.

| # | Check | What proves it | Checked on | Result |
|---|---|---|---|---|
| 8.3 | D-122: the error text of a stale session | Send a made-up well-formed id in `x-rag-session-id`, or wait past the session lifetime. Record Bedrock's error message from the audit `errorDetail`. Worked when it contains "session" and the turn answers with `sessionRestarted: true`. If not, change `SESSION_REFERENCE` (`docs/system/failure-modes.md` Q7.12) | 2026-11-19, deploy 11 | Passed, with 1 gap. A made-up UUID in `x-rag-session-id` answered 200 with a new session and `sessionRestarted: true`, so Bedrock's error matched `SESSION_REFERENCE`. Gap: the audit record has no `errorDetail` after a successful retry, so Bedrock's exact text is not recorded |
| 8.5 | D-122, mode `secret-header` only: another user's token starts a new session | Send user A's `sessionId` with user B's `x-rag-user`. Worked when: status 200 and `sessionOwnerMismatch: true` in the audit record | 2026-11-19, deploy 11 | Not run: dev runs mode `none` (no proxy secret). Covered by unit tests; run in the company account in mode `secret-header` |
| 8.6 | D-121: the allowlist ships in the bundle | The exporter's environment has no `ALLOWED_PROJECTS` or `CONFLUENCE_SPACES`; the deployed code package holds `allowed-projects.json` (and `allowed-spaces.json` when Confluence is on) with the configured list; a sync reads it | 2026-11-19, deploy 11 | Passed in part. GitLab exporter env has no `ALLOWED_PROJECTS`; its package holds `allowed-projects.json` = `["meridian/handbook"]`. Confluence is off in dev. A sync run was not started |

Related pages: `DEPLOYER.md` (its questions overlap rows 2.1, 2.2, 2.4, 4.1, 4.2 and 5.1),
`docs/system/data-flow-inventory.md` (rows 1.1, 3.1, 3.2), `docs/aws-best-practices-2026-11-18.md`
(the Well-Architected gaps), `docs/decision-log.md`.
