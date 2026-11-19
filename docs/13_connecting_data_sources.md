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
`.metadata.json` sidecar to the corpus bucket under its own prefix (`gitlab/`, `confluence/`). 2
**Standard Step Functions machines** drive it (design 69, D-133): **ExportAll** runs every exporter at
the same time, in batches, then starts **IngestAll**, which runs `StartIngestionJob` on the S3 Vectors
KB for 1 source at a time and polls to terminal. Both alert `OpsAlerts` on failure. Writes are **SHA-gated** (unchanged docs are never re-embedded) and
removals are **tombstoned**. Each run is **change-only** (GitLab compares HEAD SHAs, Confluence page
versions; D-77). The cadence is **twice daily, 03:00 and 15:00 UTC** (`SYNC_SCHEDULE_HOURS_UTC`).

### Sizing: what 1 run covers (design 69 v5.3, section 7)
- ExportAll splits each source's list into batches. A batch holds the scopes (projects or spaces)
  whose estimated calls fit half of 1 exporter call (15 minutes, the Lambda maximum), at the pacer
  rate: GitLab 80 calls a minute, Confluence 300. New scopes come first. The plan has no cap, so a
  first import ends in 1 run: 960 new GitLab projects are 48 batches, about 6 hours.
- The estimates (`plan` in `contracts/sync-protocol.contract.json`) are assumptions: a new GitLab
  project 30 calls, a known one 3; a new Confluence space 450 calls, a known one 6. The
  `RAG_INGEST_SCOPE_DONE` log lines give the real numbers per scope after the first run [VERIFY].
- Only changed documents are read. After the first sync, an unchanged project or space costs 2 calls.
- A batch saves the sync state every 200 documents. A call that times out fails its source for that
  run (the alarm `ExportDurationAlarm` warns at 80 % of the timeout); the next run goes on from the
  last save. There is no in-Lambda time budget (design 69 D5).
- The 24-hour ExportAll timeout bounds the list: about 1,820 GitLab projects
  (`exportBoundSeconds`, `tests/sync-timing.test.ts`).
- To resume sooner than the next scheduled run, start ExportAll by hand. A failed run removed its
  locks.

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
changes, (3) `sfn:StartExecution` on the ExportAll state machine with a `ClientToken` so overlapping pushes
start a sync. Overlap is handled by the per-source lock, not by the trigger: a run that finds the
lock held skips that source ([D-28](decision-log.md#d-28), design 69 D17). (`StartExecution` takes
no `ClientToken`, and coalescing ingestion *jobs* would not have helped anyway - the race was in
the exporter, before `StartIngestionJob`.) Keep it least-privilege (only `StartExecution` on that
one state machine) and
rate-limited. Until it exists, the twice-daily schedule remains the sync trigger.

To change the **cadence** without a webhook, edit `SYNC_SCHEDULE_HOURS_UTC` (currently `[3, 15]`, 1
EventBridge Scheduler schedule) in `infra/constructs/sync-timing.ts`. A fitness test bounds a missed
run and the freshness alarm against the stale-index threshold (`tests/fitness/sync-cadence.fitness.test.ts`).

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
