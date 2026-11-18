# Owner checklist

The decisions and actions that only the system owner can take, with the date each one was made.
Fill the **Decided on** and **Decision** columns; leave a row open until it is settled. The deployer
agent reads this page before it asks its own questions (`DEPLOYER.md`, section 2).

Written 2026-11-18. Items already settled that day are filled in.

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
| 5.2 | Who reads the feedback (👎 reports) and the refusal-rate alarm | Without a reader, quality drifts silently | | |
| 5.3 | Golden set: the deployer drafts it from real questions; the owner or a domain owner reviews it | The grounding threshold stays at the provisional 0.7 until tickets 13 and 14 run on it | 2026-11-18 | Deployer drafts; owner reviews |
| 5.4 | Baseline retrieval quality on a small real corpus before opening to all teams | The exact-match index has 0 rows until a real sync completes | | |
| 5.5 | Put a real GitLab token in the dev `GitlabToken` secret, or accept the daily failure | The dev secret holds a placeholder, so each scheduled sync (03:00 and 15:00 UTC) fails with HTTP 401 and emails the failure and freshness alarms. This is expected until a real token exists (the 15:00 UTC run on 2026-11-18 showed it) | | |

## Already settled on 2026-11-18 (for the record)

- Engine: Bedrock Knowledge Base on S3 Vectors in eu-west-1; managed services first.
- Models are configuration; dev runs Haiku 4.5 through the CDK-created tagged profile (D-107).
- Sync: scheduled at 03:00 and 15:00 UTC, no webhooks; sources are explicit project paths and spaces.
- Design 57 (GitLab group discovery) stays a future proposal; nothing in the handover depends on it.
- The deployer agent supplies the real GitLab token and project and the Confluence space.
- SNS email subscription for dev confirmed; design decisions need a written justification (owner rule).

Related pages: `DEPLOYER.md` (the deployer's questions reuse rows 2.1, 2.2, 2.4, 4.1, 4.2, 5.1),
`docs/system/data-flow-inventory.md` (rows 1.1, 3.1, 3.2), `docs/aws-best-practices-2026-11-18.md`
(the Well-Architected gaps), `docs/decision-log.md`.
