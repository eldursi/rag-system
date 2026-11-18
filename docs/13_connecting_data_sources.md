# Connecting data sources

How to point the RAG system at real content: **GitLab** repos (with an optional push webhook),
**Confluence** spaces (incl. images/diagrams via BDA), and the live **Jira** overlay. All source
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
removals are **tombstoned**. Default cadence is **twice daily, 03:00 and 15:00 UTC**.

---

## GitLab

### Add repositories
```bash
pnpm exec cdk deploy RagIngestionStack RagRetrievalStack $YOUR_FLAGS \
  --context gitlabProjects=platform/handbook,team-x/runbooks \
  --context gitlabBaseUrl=https://gitlab.your-company.com   # omit for gitlab.com
```
- `gitlabProjects` is a CSV of project paths (`group/subgroup/repo`). Empty = GitLab ingestion OFF.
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

### GitLab webhook (push-triggered sync) - setup guide
**Current behaviour:** ingestion runs on the **twice-daily schedule** - a code push is picked up at the
next 03:00 UTC run. This is the deliberate MVP cadence and is fine for launch.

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

To change the **cadence** without a webhook, adjust the sync `Schedule` (currently `cron(0 3 * * ? *)`
in `sync-workflow-construct.ts`).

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
- **To connect an additional space later:** append its key to `confluenceSpaces` and redeploy - the
  exporter picks it up on the next sync. To disconnect one, remove it and redeploy; its docs are
  tombstoned (never cited again).
- Pages export as clean text (storage-format XHTML → text with `[image: …]` markers); page
  attachments (images/PDFs) are captured raw under `confluence-attachments/`.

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

### Images & diagrams (multimodal, optional)
Diagram/screenshot-heavy spaces can have their attachments turned into indexed text via **Bedrock Data
Automation**. It is **OFF until a real profile ARN is supplied**:
```bash
--context bdaProfileArn=<your BDA profile ARN>
```
BDA runs after the Confluence export (04:00 UTC on the per-exporter schedule, which the sync workflow replaces when active), is version-gated (a paid call never repeats
for unchanged content), bounded per run, and fail-soft. Extracted text is attributed to the source page
(the citation lands on the page holding the image).

---

## Jira (live status overlay, not ingestion)
Jira issue status changes too fast to index, so the exact tier fetches it **live** at query time and
merges it fail-soft (a Jira outage → doc-only answer, `liveDegraded` audited). It is **OFF until all
three env vars are set** on the query Lambda (`compose.ts`): `JIRA_BASE_URL`, `JIRA_EMAIL`,
`JIRA_API_TOKEN`. Otherwise the production default is a no-op. A query mentioning a Jira key
(e.g. `SRE-204`) then leads its answer with the current issue status.

---

## Quick reference
| Source | Turn on with | Secret | Cadence |
|---|---|---|---|
| GitLab | `gitlabProjects` (+ `gitlabBaseUrl`) | `GitlabToken` `{token}` (`read_api`) | 03:00 + 15:00 UTC (webhook = documented next step) |
| Confluence | `confluenceSpaces` (+ `confluenceBaseUrl`) | `ConfluenceToken` `{email,token}` | 03:00 + 15:00 UTC |
| Confluence images | `bdaProfileArn` | (uses Confluence secret) | 04:00 UTC (per-exporter schedule) |
| Jira live | `JIRA_*` env on the query Lambda | Jira API token | live per query |
