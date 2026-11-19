# Connecting data sources

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page gives the detail for each source (GitLab and Confluence). It is not a deploy procedure.

How to point the RAG system at real content: **GitLab** repos and **Confluence** spaces (page text). There is no Jira source (D-47). All source
config is CDK **context** flags + **Secrets Manager** values; adding a source is a config change +
redeploy, not a code change.

> **ADR-0010 gate (all sources):** index only **employee-readable, source-owner-approved** content.
> Every source is closed by default - an unset allowlist means that source simply doesn't run. Get the
> owner's OK before adding a repo/space to the allowlist.

> **A PRODUCTION deploy needs BOTH text sources, not one.** The stacks are happy with a single source
> (`workflowActive` is an OR), so connecting only GitLab works fine in dev and reads as finished here.
> `assertDeployableProductionConfig` is stricter: it checks GitLab and Confluence **independently**
> (`infra/deployment-config.ts:173-178`) and refuses production while either scope is unconfigured -
> so a correctly connected GitLab still fails with *"Confluence text-source scope is not configured"*.
> Check with `pnpm run deploy:review --config deployment/production.json`, which lists every
> unconfigured field at once; `deploy:validate` exits 0 here and will not tell you. Relaxing the gate
> to one source is an **owner decision**, not a config tweak - it is a safety gate.

## How ingestion flows (so the config makes sense)
Each source has an **exporter Lambda** that pulls content, writes clean Markdown + a typed
`.metadata.json` sidecar to the corpus bucket under its own prefix (`gitlab/`, `confluence/`), and the
**Standard Step Functions sync** runs `StartIngestionJob` on the S3 Vectors KB and polls to terminal,
alerting `OpsAlerts` on failure. Writes are **SHA-gated** (unchanged docs are never re-embedded) and
removals are **tombstoned**. Each run is **change-only** (GitLab compares HEAD SHAs, Confluence page
versions; D-77). The cadence is **twice daily, 03:00 and 15:00 UTC** (`SYNC_SCHEDULE_HOURS_UTC`).

### Sizing: what 1 run covers (D-96)
- An exporter run lasts at most 15 minutes, the Lambda maximum. The engine starts no new project or
  space with less than 90 s left, so a run reads documents for about 13.5 minutes.
- The engine reads the documents one after the other. The documents per run therefore depend on the
  source's API latency: at 0.3 s per document, 1 run reads about 2,700 documents (inferred; [VERIFY]
  with `REPORT Duration` after the first real run).
- Only changed documents are read. After the first sync, an unchanged project or space costs 2 calls.
- The first sync of a large corpus can need more than 1 run. The engine saves the sync state after
  each project or space, and the next run continues with the projects or spaces it did not reach.
  Until the first complete run, the source has no watermark and `BudgetStopAlarm` pages OpsAlerts.
- The unit of progress is 1 project or space. One project or space with more documents than 1 run
  can read never completes; the next step is ticket 35 (fan-out per scope, not built).
- **Known limit: the listing comes first and saves nothing.** Before it reads any document, the
  engine lists every project or space (`run_sync` calls `adapter.list_changes`), and the time check
  runs only after that. A first GitLab listing costs about 5 calls per project, so about 960 projects
  need about 24 minutes at 0.3 s per call [VERIFY]. That is more than 1 run: the run times out,
  nothing is saved, and the next run lists again. Ticket 69 (design v4, batches, not built) fixes it.
  Until then, keep a first GitLab list well below that size (the design suggests at most 300).
- The exact-row rewrite window (after a sync-state format change) reads every document again on
  each run until 1 run completes. On a corpus larger than 1 run, it does not close.
- To resume sooner than the next scheduled run, start the sync state machine by hand. The
  incomplete run released its lease.

---

## GitLab

### Add repositories
```bash
pnpm exec cdk deploy RagIngestionStack RagRetrievalStack $YOUR_FLAGS \
  --context gitlabProjects=platform/handbook,team-x/runbooks \
  --context gitlabBaseUrl=https://gitlab.your-company.com   # omit for gitlab.com
```
- `gitlabProjects` is a CSV of project paths (`group/subgroup/repo`). Empty = GitLab ingestion OFF.
  The list ships inside the exporter's deployment package as `allowed-projects.json`, not as an env var
  (Lambda env vars hold 4 KB in total), so a change needs a redeploy (D-121).
- **Only Markdown (`.md`) file changes are ingested** (owner constraint - do not broaden). Each `.md`
  becomes one citable document; front-matter `title`/`date`/`status: deprecated`/`identifiers` feed the
  sidecar (title + `modified_at` freshness + `deprecated` suppression + exact-identifier lookup).

### The token (Secrets Manager)
CDK creates an empty `GitlabToken` secret; put a **read-only** PAT into it (a **service account's**,
not a person's):
```bash
GITLAB_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?contains(LogicalResourceId,'GitlabToken')].PhysicalResourceId" --output text)
# Read it silently into a umask-077 file: a token passed as an argument lands in shell
# history and shows in `ps`. See docs/17_secrets_and_tokens.md.
umask 077
read -rs -p 'GitLab token (input hidden): ' TOKEN && echo
printf '{"token":"%s"}' "$TOKEN" > gl.json && unset TOKEN
aws secretsmanager put-secret-value --secret-id "$GITLAB_SECRET" --secret-string file://gl.json
rm -P gl.json
```
Scope: **`read_api`** only (`read_repository` cannot call `/projects` or `/repository/tree`). Rotating the token = another `put-secret-value` (no redeploy).

### GitLab webhook (push-triggered sync) - design only, not built
**Current behaviour:** there is no webhook (D-77). Ingestion runs on the **twice-daily schedule** - a
code push is picked up at the next 03:00 or 15:00 UTC run. This is the deliberate MVP cadence and is
fine for launch.

**To trigger a sync on every push** instead of waiting for the timer, set up a webhook. This needs a
small **receiver** on the AWS side (an API Gateway route + Lambda that validates the webhook secret and
calls `StartExecution` on the existing sync state machine). **This receiver is not built yet** - it is
the documented next step; the design and the GitLab-side setup are below so it is ready to wire.

*GitLab side* (once the receiver URL exists) - **Project → Settings → Webhooks → Add new webhook**:
- **URL:** the receiver's HTTPS endpoint.
- **Secret token:** a strong random value (store it in a Secrets Manager secret the receiver reads and
  compares against the incoming `X-Gitlab-Token` header - reject on mismatch).
- **Trigger:** **Push events**, filtered to your default branch (e.g. `main`).
- Leave SSL verification **on**.

*AWS side (the receiver to add):* a Lambda behind API Gateway that (1) constant-time-compares
`X-Gitlab-Token` to the stored secret and drops anything else, (2) ignores pushes with no `.md`
changes, (3) `sfn:StartExecution` on the sync state machine with a `ClientToken` so overlapping pushes
start a sync. Overlap is handled by the per-source lease, not by the trigger: a run that cannot
take the lease exports nothing and alerts ([D-28](decision-log.md#d-28)). (`StartExecution` takes
no `ClientToken`, and coalescing ingestion *jobs* would not have helped anyway - the race was in
the exporter, before `StartIngestionJob`.) Keep it least-privilege (only `StartExecution` on that
one state machine) and
rate-limited. Until it exists, the twice-daily schedule remains the sync trigger.

To change the **cadence** without a webhook, edit `SYNC_SCHEDULE_HOURS_UTC` (currently `[3, 15]`, one
EventBridge rule per hour) in `infra/constructs/sync-workflow-construct.ts`. A fitness test bounds the
gap against the machine timeout and the stale-index threshold.

---

## Confluence

### Add / connect spaces
```bash
pnpm exec cdk deploy RagIngestionStack RagRetrievalStack $YOUR_FLAGS \
  --context confluenceBaseUrl=https://your-company.atlassian.net \
  --context confluenceSpaces=ENG,OPS,SEC        # CSV of SPACE KEYS (not names)
```
- `confluenceSpaces` is a CSV of **space keys** (the short key in a space URL, e.g. `ENG`). Empty =
  Confluence ingestion OFF; the exporter fails closed with zero spaces (ADR-0010).
- The list ships inside the exporter's deployment package as `allowed-spaces.json`, not as an env var (D-121).
- **To connect an additional space later:** append its key to `confluenceSpaces` and redeploy - the
  exporter picks it up on the next sync. To disconnect one, remove it and redeploy; its docs are
  tombstoned (never cited again).
- Pages export as the HTML that Confluence renders (`body-format=export_view`): macros are
  expanded and links are absolute. The Bedrock default parser reads the `.html` file
  ([D-126](decision-log.md#d-126)). Page
  attachments are not exported ([D-71](decision-log.md#d-71)).

### The credentials (Secrets Manager)
```bash
CONF_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?contains(LogicalResourceId,'ConfluenceToken')].PhysicalResourceId" --output text)
# Read it silently into a umask-077 file: a token passed as an argument lands in shell
# history and shows in `ps`. See docs/17_secrets_and_tokens.md.
umask 077
read -rs -p 'Confluence API token (input hidden): ' TOKEN && echo
printf '{"email":"svc@your.co","token":"%s"}' "$TOKEN" > cf.json && unset TOKEN
aws secretsmanager put-secret-value --secret-id "$CONF_SECRET" --secret-string file://cf.json
rm -P cf.json
```
Create the API token at `id.atlassian.com/manage-profile/security/api-tokens`. Use a **service
account** with read access to exactly the approved spaces.

---

## Quick reference
| Source | Turn on with | Secret | Cadence |
|---|---|---|---|
| GitLab | `gitlabProjects` (+ `gitlabBaseUrl`) | `GitlabToken` `{token}` (`read_api`) | 03:00 + 15:00 UTC (no webhook, D-77) |
| Confluence | `confluenceSpaces` (+ `confluenceBaseUrl`) | `ConfluenceToken` `{email,token}` | 03:00 + 15:00 UTC |
