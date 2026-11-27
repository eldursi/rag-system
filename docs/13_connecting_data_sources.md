# Connecting data sources

> **Start page for the company account: [`DEPLOYER.md`](https://github.com/eldursi/rag-system/blob/main/DEPLOYER.md) (repo root, not on this site).** This page gives the detail for each source (GitLab and Confluence). It is not a deploy procedure.

How to point the RAG system at real content:

- **Sources:** **GitLab** repos and **Confluence** spaces (pages). There is no Jira source (D-47).
- **Config:** CDK **context** flags plus **Secrets Manager** values.
- **To add a source:** change the config and redeploy. You do not change code.

> **ADR-0010 gate (all sources):** index only **employee-readable, source-owner-approved** content.
> Every source is closed by default. An unset allowlist means that source does not run. Get the
> owner's OK before you add a repo or space to the allowlist.

**A PRODUCTION deploy needs at least 1 text source: GitLab, Confluence or both (D-158).**
`assertDeployableProductionConfig` (`infra/deployment-config.ts`) checks each source:

| Source state | List | Base URL | Review result |
|---|---|---|---|
| Configured | At least 1 entry | The real URL | Accepted |
| Unset (a source you do not use) | Empty | The placeholder URL | Accepted, if the other source is configured |
| Half-configured | At least 1 entry | The placeholder URL | Refused |
| Half-configured | Empty | A real URL | Refused |
| No source at all | Both empty | Both placeholders | Refused |

Check with `pnpm run deploy:review --config deployment/production.json`. It lists every unconfigured field
at once. `deploy:validate` exits 0 here and does not tell you.

## How ingestion flows (so the config makes sense)

- Each source has an **exporter Lambda**. It writes to the corpus bucket under its own prefix (`gitlab/`, `confluence/`).
- The content is GitLab Markdown or Confluence rendered HTML (D-126). Each file has a typed `.metadata.json` metadata file.
- 2 **Standard Step Functions machines** drive the exporters (design 69, D-133).
- Writes are **SHA-gated**: the system never re-embeds unchanged docs. Removals are **tombstoned**.
- Each run is **change-only**: GitLab compares HEAD SHAs, Confluence page versions (D-77).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30}}}%%
flowchart TD
  S["EventBridge Scheduler<br/>03:00 and 12:00 UTC"] --> EA["ExportAll<br/>runs every exporter at the same time, in batches"]
  EA --> X["Exporters write changed files only<br/>(SHA gate) and tombstone removals"]
  X --> B["S3 corpus bucket<br/>gitlab/ and confluence/"]
  B --> IA["IngestAll<br/>StartIngestionJob, 1 source at a time"]
  IA --> P{"Poll every 60 s:<br/>job in a final state?"}
  P -->|"COMPLETE, 0 failed,<br/>export complete"| OK["Commit the Source Watermark"]
  P -->|"COMPLETE, 0 failed,<br/>export incomplete"| REL["Release the lock, no email<br/>freshness alarm after about 22 h"]
  P -->|"FAILED, STOPPED<br/>or failed documents"| AL["Email to OpsAlerts"]

  classDef good fill:#6fcf8633,stroke:#1f8a43,stroke-width:2px
  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  classDef bad fill:#f08a9633,stroke:#b8323f,stroke-width:2px
  class OK good
  class REL warn
  class AL bad
```

Sources for the picture: `SYNC_SCHEDULE_HOURS_UTC` and `SYNC_TIMING.pollInterval` (`infra/constructs/sync-timing.ts`);
`infra/constructs/export-all-construct.ts`; `infra/constructs/ingest-all-construct.ts` (`IngestionDone?-<source>`, `ExportWasComplete?-<source>`). Both machines alert `OpsAlerts` on failure. An incomplete export sends no email: `IngestAllSourceFreshnessAlarm<source>` fires after about 22 h without a new watermark (`FRESHNESS_ALARM_WINDOW_HOURS`, D-137).

### Sizing: what 1 run covers (design 69 v5.3, section 7)

- ExportAll splits each source's list into batches. A batch holds the scopes (projects or spaces)
  whose estimated calls fit half of 1 exporter call (15 minutes, the Lambda maximum), at the pacer rate.
- New scopes come first. The plan has no cap, so a first import ends in 1 run: 960 new GitLab projects
  are 48 batches, about 6 hours.
- The estimates below (`plan` in `contracts/sync-protocol.contract.json`) are assumptions. The
  `RAG_INGEST_SCOPE_DONE` log lines give the real numbers per scope after the first run [VERIFY].

| Source | Calls per minute (pacer) | Calls for a new scope | Calls for a known scope |
|---|---|---|---|
| GitLab (1 project) | 80 | 30 | 3 |
| Confluence (1 space) | 300 | 450 | 6 |

- Only changed documents are read. After the first sync, an unchanged project or space costs 2 calls.
- The 24-hour ExportAll timeout bounds the list: about 1,820 GitLab projects
  (`exportBoundSeconds`, `tests/sync-timing.test.ts`).
- To resume sooner than the next scheduled run, start ExportAll by hand. A failed run removed its
  locks.

**When a batch times out** (D-136). A batch saves the sync state every 200 documents. There is no in-Lambda
time budget (design 69 D5). The alarm `IngestionExportDurationAlarm` (GitLab) or
`ConfluenceIngestionExportDurationAlarm` warns at 80 % of the timeout.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30}}}%%
flowchart TD
  T1["1 exporter call times out"] --> T2["Only that batch is incomplete"]
  T2 --> T3["The later batches still run"]
  T3 --> T4["The source is ingested<br/>without a new watermark"]
  T4 --> T5["The next run goes on<br/>from the last save"]

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class T2 warn
```

---

## GitLab

### Add repositories

- **Production:** set `gitlabProjects` (a JSON list) and `gitlabBaseUrl` in `deployment/production.json`, then
  deploy through GitLab CI ([`DEPLOYER.md`](https://github.com/eldursi/rag-system/blob/main/DEPLOYER.md), sections 3 and 4).
- **Dev account only**, from a laptop ([deploy from a laptop](deploy-dev-from-a-laptop.md)). This previews;
  add `--deploy` to deploy:

```bash
./scripts/deploy-dev.sh \
  --context gitlabProjects=platform/handbook,team-x/runbooks \
  --context gitlabBaseUrl=https://gitlab.your-company.com   # omit for gitlab.com
```

- `gitlabProjects` is a CSV of project paths (`group/subgroup/repo`). Empty = GitLab ingestion OFF.
  The list ships inside the exporter's deployment package as `allowed-projects.json`. It is not an env var,
  because Lambda env vars hold 4 KB in total. A change needs a redeploy (D-121).
- **Only Markdown (`.md`) file changes are ingested** (owner constraint - do not broaden). Each `.md`
  becomes one citable document; front-matter `title`/`date`/`status: deprecated`/`identifiers` feed the
  metadata file (title + `modified_at` freshness + `deprecated` suppression + exact-identifier lookup).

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

### Sync trigger
There is no webhook (D-77). Ingestion runs on the **twice-daily schedule** - a code push is picked
up at the next 03:00 or 12:00 UTC run.

To change the **cadence**, edit `SYNC_SCHEDULE_HOURS_UTC` (currently `[3, 12]`, 1
EventBridge Scheduler schedule) in `infra/constructs/sync-timing.ts`. A fitness test checks that a missed
run and the freshness alarm stay within the stale-index threshold (`tests/fitness/sync-cadence.fitness.test.ts`).

---

## Confluence

### Add / connect spaces

- **Production:** set `confluenceSpaces` (a JSON list) and `confluenceBaseUrl` in `deployment/production.json`, then
  deploy through GitLab CI ([`DEPLOYER.md`](https://github.com/eldursi/rag-system/blob/main/DEPLOYER.md), sections 3 and 4).
- **Dev account only**, from a laptop ([deploy from a laptop](deploy-dev-from-a-laptop.md)). This previews;
  add `--deploy` to deploy:

```bash
./scripts/deploy-dev.sh \
  --context confluenceBaseUrl=https://your-company.atlassian.net \
  --context confluenceSpaces=ENG,OPS,SEC        # CSV of SPACE KEYS (not names)
```

- `confluenceSpaces` is a CSV of **space keys** (the short key in a space URL, e.g. `ENG`). Empty =
  Confluence ingestion OFF. The exporter fails closed with zero spaces (ADR-0010).
- The list ships inside the exporter's deployment package as `allowed-spaces.json`, not as an env var (D-121).
- **To connect an additional space later:** append its key to `confluenceSpaces` and redeploy. The
  exporter picks it up on the next sync. To disconnect one, remove it and redeploy. The system tombstones its docs,
  so it never cites them again.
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
| GitLab | `gitlabProjects` (+ `gitlabBaseUrl`) | `GitlabToken` `{token}` (`read_api`) | 03:00 + 12:00 UTC (no webhook, D-77) |
| Confluence | `confluenceSpaces` (+ `confluenceBaseUrl`) | `ConfluenceToken` `{email,token}` | 03:00 + 12:00 UTC |
