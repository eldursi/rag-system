# Live proof: dev deployment of 2026-11-18

> **Dated record** of 2026-11-18, at commit 0ff7bc7. It shows the system as it was on that day; later
> changes are in the decision log. To deploy, use `DEPLOYER.md` (company account) or
> [deploy-dev-from-a-laptop.md](../deploy-dev-from-a-laptop.md) (dev account).

This page records 2 things: what the first development deploy proved, and what it did not prove. Every fact comes from the session log of 2026-11-18 and from this
repository.

| Item | Value |
|---|---|
| Account and region | the shared dev account, eu-west-1 |
| Stacks | `RagIngestionStack`, `RagRetrievalStack` |
| Knowledge Base | `V6FGDQ4WNO` |
| Data sources | `OZEC9DBED9` (gitlab), `WCWWPSFPUH` (confluence) |
| Generation model | `eu.anthropic.claude-haiku-4-5-20251001-v1:0` |
| Source configured | placeholder `gitlabProjects=meridian/handbook`, so the query path has a source |

## What was proven

Each row names a claim and the evidence for it.

| Claim | Evidence line |
|---|---|
| Preview creates only new resources. | Preview: 120 added, 0 removed, no replacement. |
| The deploy works end to end. | Deploy attempt 6 succeeded (see the lessons below). |
| The seed corpus is indexed. | Ingestion job `B4TUDYOGDN` indexed 11/11 seed documents. |
| The index has the expected shape. | `GetIndex` printed dimension 1024 and metric cosine. |
| The source commit is transactional. | `CommitSource` invoked directly: commit as the lease owner wrote the watermark and deleted the lock. |
| A second owner cannot commit. | The same call as a different owner returned `LeaseLost`. |
| The deployed API passes the smoke test. | `SMOKE OK`, 7/7 PASS. |
| A grounded question gets a cited answer. | Cited answer returned. |
| An out-of-corpus question is refused. | Refusal returned. |
| An identifier question gets an answer. | Identifier answer returned. |
| The operator pause blocks answers. | HTTP 503 `freshness/paused`. |
| The daily cap blocks questions past 10. | HTTP 429 `cost/over-cap` at 10. |
| Every outcome is audited. | Audit records for answered, refused, error and rejected requests carry `outcome`, `status`, `errorKind`, `retrievalTrace` and `citedUris`. |
| Observability exists. | The dashboard is present and the 3 query alarms are `OK`. |
| A freshness alarm fires when no sync has run. | `SourceFreshnessAlarm-gitlab` is in `ALARM` (no successful sync yet; expected, see the [RUNBOOK](../RUNBOOK.md)). |
| A failed sync cleans up. | Workflow run: `Export-gitlab`, `NotifyFailure`, `ReleaseLockOnFailure`, `SyncFailed` (HTTP 401, no token). The lease was released and the watermark kept. |
| The alert email subscription. | `PendingConfirmation` at the time of this deploy. The SNS email subscription was confirmed on 2026-11-18. Delivery of a test alarm is not yet recorded. |
| Model availability in this account. | Haiku 4.5 and Sonnet 4.6 accept calls. The 5.x models answer "not available for this account". Sonnet 4.5 is Legacy and refused. |

## Deploy lessons

The deploy needed 6 attempts. Each failure produced a fix.

| Attempt | What happened | Lesson and fix |
|---|---|---|
| 1 | Stopped at the CDK IAM approval prompt: no terminal was attached. | `deploy-dev.sh --deploy --yes` skips the prompt for a person who reviewed the diff. The deploy guide now says so (Step 11). |
| 2 | Re-run with the approval flag repeated. | Same cause as attempt 1. |
| 3 | First success, with Sonnet 4.5. | With no source, `/query` returns 502 ([D-35](../decision-log.md#d-35), [D-72](../decision-log.md#d-72)). |
| 4 | Redeployed with `--context gitlabProjects=meridian/handbook`. | One configured source gives the query Lambda something to enforce and creates the sync workflow. |
| 5 | Bedrock refused the Legacy Sonnet 4.5, so Haiku 4.5 was used. The retrieval stack rolled back on the Cost Anomaly monitor limit. | The default model is now Haiku 4.5 ([D-45](../decision-log.md#d-45) amendment, [D-86](../decision-log.md#d-86)). The preflight checks the model lifecycle and sends 1 probe token. |
| 6 | Added `anomalyMonitorArn` for the account's existing monitor. Success. | An account holds 1 AWS-services monitor, so the stack subscribes to it instead of creating one ([D-84](../decision-log.md#d-84) amendment). The preflight flags this. |

The 4 lessons are:

- With no terminal, use `--yes`.
- A query path needs a source.
- Bedrock refuses a Legacy model, even when the account lists it as available.
- An existing anomaly monitor needs `anomalyMonitorArn`.

## Still unproven

| Item | What unlocks it |
|---|---|
| A real GitLab or Confluence sync | A source token in Secrets Manager (see [sources and tokens](../13_connecting_data_sources.md)) and owner approval of the source. |
| The `ENHANCED` index mode | A check that reads it. The CLI 2.36.43 `GetIndex` has no `indexMode` field (ticket 51). Update 2026-11-18: proven later the same day. The raw `GetIndex` and `GetVectorBucket` bodies show `ENHANCED`, and ticket 51 is closed ([D-106](../decision-log.md#d-106)). |
| Tagged spend in Cost Explorer | Activating the `project` cost-allocation tag, then up to 48 hours of waiting (ticket 02; [ADR-0018](../adr/0018-scope-the-daily-budget-to-this-projects-cost-allocation-tag.md) amendment). |
| The stale-index warning after 48 hours | A completed sync, then an index whose watermark is over 48 hours old ([D-75](../decision-log.md#d-75)). |
| The circuit breaker on a budget notification | A budget notification that reaches the breaker topic. It has not fired. |
| Alert email delivery | The SNS email subscription was confirmed on 2026-11-18. A test alarm delivered by email is not yet recorded. |

To repeat these checks in a dev account, follow [deploy-dev-from-a-laptop.md](../deploy-dev-from-a-laptop.md) and the
[runbook](../RUNBOOK.md).
