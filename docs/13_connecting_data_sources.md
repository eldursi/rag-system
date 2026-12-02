# Sources and tokens

> **Company account deploy: `DEPLOYER.md` (repo root).** This page is the reference for each source
> (GitLab and Confluence), its token and its settings. It is not a deploy procedure.

- **Sources:** GitLab repositories (Markdown files) and Confluence spaces (pages). There is no Jira source.
- **Settings:** CDK context values (non-secret) plus 1 Secrets Manager secret per source (the token).
- **To add or remove a source scope:** change the setting and redeploy. No code changes.

> **Index only employee-readable content that its Content owner approved (ADR-0010).** Every source is closed by
> default: an unset list means that source does not run. Get the Content owner's OK before you add a
> project or space.

## Production needs at least 1 source

`assertDeployableProductionConfig` (`infra/deployment-config.ts`) checks each source:

| Source state | List | Base URL | Review result |
|---|---|---|---|
| Configured | At least 1 entry | The real URL | Accepted |
| Unset (a source you do not use) | Empty | The placeholder URL | Accepted, if the other source is configured |
| Half-configured | At least 1 entry | The placeholder URL | Refused |
| Half-configured | Empty | A real URL | Refused |
| No source at all | Both empty | Both placeholders | Refused |

Check with `pnpm run deploy:review --config deployment/production.json`. It lists every unconfigured
field at once. `deploy:validate` checks only the structure, so it exits 0 here.

## How ingestion flows

- Each source has an exporter Lambda. It writes to the corpus bucket under its own prefix (`gitlab/`, `confluence/`).
- The content is GitLab Markdown or Confluence rendered HTML. Each file has a `.metadata.json` metadata file.
- 2 Standard Step Functions machines run the sync: ExportSource (1 execution per source) drives the exporters, then IngestSource indexes.
- Writes are SHA-gated: unchanged documents are never re-embedded. Removed documents get a removal marker.
  Old vectors can remain until a successful indexing job. For urgent removal, use the
  [Content pause procedure](RUNBOOK.md#content-pause-blocks-every-answer).
- Each run reads changes only: GitLab compares commit SHAs, Confluence compares page versions.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30}}}%%
flowchart TD
  S["EventBridge Scheduler<br/>1 schedule per source, twice a day"] --> EA["ExportSource<br/>1 execution per source, 1 child per scope"]
  EA --> X["Exporters write changed files only<br/>(SHA gate) and mark removals"]
  X --> B["S3 corpus bucket<br/>gitlab/ and confluence/"]
  B --> IA["IngestSource<br/>StartIngestionJob, 1 source at a time"]
  IA --> P{"Poll every 60 s:<br/>job in a final state?"}
  P -->|"COMPLETE, 0 failed,<br/>export complete"| OK["Commit the last complete sync"]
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
`infra/constructs/export-source-construct.ts`; `infra/constructs/ingest-source-construct.ts`. An incomplete export sends
no email: `IngestSourceSourceFreshnessAlarm<source>` fires after about 22 h without a new last complete sync
(`FRESHNESS_ALARM_WINDOW_HOURS`).

### Sizing: what 1 run covers

- ExportSource starts 1 child execution per scope (project or space). Step Functions starts the next scope
  when a child ends. The setting `sourceExport.<source>.concurrency` (default 1, at most 40) sets how many run at once.
- Each child loops a worker call of up to 15 minutes (the Lambda maximum). The worker returns `done`, `more`,
  `wait` or `busy`. A scope ends `incomplete` after `maxRoundsPerScope` rounds (default 8).
- The rate limits are settings, not measured numbers: `requestsPerMinute` 200 for GitLab and 300 for Confluence.
  The `RAG_INGEST_SCOPE_DONE` log lines give the real numbers per scope after the first run [VERIFY].
- Only changed documents are read. After the first sync, an unchanged project or space costs few calls.
- The list size does not bound the run: each child execution has its own history. Synth refuses a setting
  whose worst case passes a limit (D-257 to D-261).
- The schedules are off until the setting `syncSchedulesEnabled` is `true`. Turn it on only after a manual
  sync with real tokens completes.
- To resume sooner than the next scheduled run, start ExportSource by hand, once per source. A failed run
  removed its lock. IngestSource then runs as `<source>-<name>`.

```bash
aws stepfunctions start-execution --state-machine-arn "$SM" --name "<name>" --input '{"source":"gitlab"}'
```

**When a scope times out.** The worker saves a checkpoint per scope
(`ingestion-state/<source>/scopes/<scope>.json`). The alarm `IngestionExportDurationAlarm` (GitLab) or
`ConfluenceIngestionExportDurationAlarm` warns at 80 % of the timeout.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30}}}%%
flowchart TD
  T1["1 worker call times out"] --> T2["Only that scope is incomplete"]
  T2 --> T3["The other scopes still run"]
  T3 --> T4["The source is ingested<br/>with no new last complete sync"]
  T4 --> T5["The next run goes on<br/>from the scope checkpoint"]

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class T2 warn
```

### Long project and space lists

- **Where the lists live.** Only in `deployment/production.json` (`gitlabProjects`, `confluenceSpaces`).
  The checked-in file keeps placeholder lists; the real lists stay in the copy that the company pipeline deploys.
- **How they reach the Lambda.** A list is not an environment variable: a Lambda allows 4 KB of
  environment variables in total, and 960 project paths are about 47 KB. `deploy:production` passes each
  list as 1 `--context` value (`contextArguments` in `infra/deployment-config.ts`, no shell). CDK writes it
  into the exporter package as `allowed-projects.json` or `allowed-spaces.json`. The exporter reads the
  file when it starts.
- **A change needs a redeploy.** The list is part of the deployed code. The next sync uses the new list
  and puts a removal marker on the documents of a removed project or space.
- **A bad list stops the sync, not the index.** A missing, empty or malformed file makes the exporter fail
  when it starts, and `IngestionExportErrorsAlarm` or `ConfluenceIngestionExportErrorsAlarm` fires. The
  exporter never falls back to "index everything".

| List size | Fits? | Source |
|---|---|---|
| 960 GitLab paths | Yes. About 47 KB in the file and on the CDK command line. 1 child execution per project. | `tests/export-allowlist-synth.test.ts` |
| About 2,500 project paths | The limit of 1 command-line argument, about 128 KB on Linux [VERIFY: Linux kernel limit, not an AWS number]. Past that, stop and report. | - |

To count and size a list before a deploy (no AWS call):

```bash
jq '.context.gitlabProjects | length' deployment/production.json
jq -r '.context.gitlabProjects | join(",")' deployment/production.json | wc -c
```

---

## GitLab

### Add repositories

- **Production:** set `gitlabProjects` (a JSON list) and `gitlabBaseUrl` in `deployment/production.json`,
  then deploy through GitLab CI (`DEPLOYER.md`, sections 3 and 4).
- **Dev account only**, from a laptop ([deploy from a laptop](deploy-dev-from-a-laptop.md)). This
  previews; add `--deploy` to deploy:

```bash
./scripts/deploy-dev.sh \
  --context gitlabProjects=platform/handbook,team-x/runbooks \
  --context gitlabBaseUrl=https://gitlab.your-company.com   # omit for gitlab.com
```

- `gitlabProjects` is a comma-separated list of full project paths (`group/subgroup/repo`). Empty means
  GitLab ingestion is off. Setting it also turns the sample-corpus seed off.
- `gitlabBaseUrl` is the root address of the GitLab host. Do not add `/api/v4`: the code adds it.
- **Only Markdown (`.md`) files are ingested** (owner constraint: do not broaden). Each `.md` file becomes
  1 citable document. Front matter `title`, `date`, `status: deprecated` and `identifiers` feed the metadata file.

### The GitLab token

- Secret `GitlabToken`, JSON shape `{"token":"glpat-xxxx"}`.
- Use a group or project access token of a service account (a bot user), role Reporter, not a person's token.
  For several projects, use a group access token on a group that holds all of them.
- Scope **`read_api`** only. `read_repository` is not enough: GitLab limits it to Git-over-HTTP and the
  repository files API, and the exporter also calls `/projects/:id` and `/repository/tree`
  ([GitLab token scopes](https://docs.gitlab.com/security/tokens/access_token_scopes/), checked 2026-11-18).
- gitlab.com tokens expire after at most 365 days. The sync then fails with HTTP 401 until the token is replaced.

### When GitLab content syncs

There is no webhook. A push is picked up at the next scheduled run ([sync times](system/architecture.md#the-ingestion-path-end-to-end)). To change the cadence,
edit `SYNC_SCHEDULE_HOURS_UTC` in `infra/constructs/sync-timing.ts`.
`tests/architecture/sync-cadence.architecture.test.ts` checks that a missed run and the freshness alarm stay within
the stale-index threshold.

---

## Confluence

### Add or remove spaces

- **Production:** set `confluenceSpaces` (a JSON list) and `confluenceBaseUrl` in `deployment/production.json`,
  then deploy through GitLab CI (`DEPLOYER.md`, sections 3 and 4).
- **Dev account only**, from a laptop. This previews; add `--deploy` to deploy:

```bash
./scripts/deploy-dev.sh \
  --context confluenceBaseUrl=https://api.atlassian.com/ex/confluence/<cloudId> \
  --context confluenceSpaces=ENG,OPS,SEC        # space KEYS, not names
```

- `confluenceSpaces` is a comma-separated list of space keys (the short key in a space URL, for example `ENG`).
  Empty means Confluence ingestion is off. It does not change the sample-corpus seed.
- To remove a space, take it out of the list and redeploy. The next sync puts a removal marker on its pages.
- `confluenceBaseUrl` depends on the token type. The wrong form gives HTTP 401 on every sync:
  - Scoped API token (the default): `https://api.atlassian.com/ex/confluence/<cloudId>`. Read the cloud id
    with `curl -s https://<site>.atlassian.net/_edge/tenant_info` (it prints `{"cloudId":"<uuid>"}`).
  - Classic API token: `https://<site>.atlassian.net`.
- Pages export as the HTML that Confluence renders (`body-format=export_view`): macros are expanded and
  links are absolute. Page attachments are not exported.

### The Confluence token

- Secret `ConfluenceToken`, JSON shape `{"email":"svc@you.co","token":"xxxx"}`.
- A service account with read access to exactly the approved spaces. A scoped token needs
  `read:space:confluence` and `read:page:confluence`.
- Create the token at `id.atlassian.com/manage-profile/security/api-tokens`.

---

## Put a token into its secret

Tokens go only into Secrets Manager. Never put a token in `deployment/production.json`, `cdk.json`, a
context value, Git, a CI artifact or shell history. CDK creates both secrets with a random placeholder
value; replace the value of each source you use after the deploy. The secret of an unused source can
stay a placeholder.

> Do not pass the token as a command-line argument: `--secret-string '{"token":"glpat-..."}'` writes it
> into shell history and shows it in `ps` while the call runs. Read it with `read -rs` (no echo) into a
> file that `umask 077` makes private, and pass `file://`.

```bash
GITLAB_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack --region eu-west-1 \
  --query "StackResources[?contains(LogicalResourceId,'GitlabToken')].PhysicalResourceId" --output text)

umask 077                                  # the file below is readable only by you
read -rs -p 'GitLab token (input hidden): ' TOKEN && echo && \
  (set -o noclobber; printf '{"token":"%s"}' "$TOKEN" > gl.json ) && unset TOKEN && \
  aws secretsmanager put-secret-value --region eu-west-1 --secret-id "$GITLAB_SECRET" --secret-string file://gl.json && \
rm -P gl.json                              # macOS; use `shred -u` on Linux and in CloudShell

CONF_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack --region eu-west-1 \
  --query "StackResources[?contains(LogicalResourceId,'ConfluenceToken')].PhysicalResourceId" --output text)

read -rs -p 'Confluence API token (input hidden): ' TOKEN && echo && \
  (set -o noclobber; printf '{"email":"svc@you.co","token":"%s"}' "$TOKEN" > cf.json ) && unset TOKEN && \
  aws secretsmanager put-secret-value --region eu-west-1 --secret-id "$CONF_SECRET" --secret-string file://cf.json && \
rm -P cf.json
```

Replace `svc@you.co` with the email of the Confluence service account. The shell refuses to overwrite an
existing token file. If that happens, stop and inspect the existing file before removing it and retrying.
Each `put-secret-value` prints a `VersionId`. If a command fails or you interrupt it, remove the temporary
file and unset `TOKEN` before retrying.
To rotate a token, run the same commands again: no redeploy.

---

## Settings that are not tokens

| Context key | Value | Notes |
|---|---|---|
| `modelArn` | the `eu.` inference-profile ARN | Required on every deploy. CDK copies it into an application inference profile with the tag `project=rag-system`, so the budget sees model spend. Do not create that copy by hand. |
| `gitlabProjects`, `gitlabBaseUrl` | see GitLab above | |
| `confluenceSpaces`, `confluenceBaseUrl` | see Confluence above | |
| `dailyCap` | the org-wide question cap per UTC day | Values: `DEPLOYER.md`, "The file, filled". Every question counts. |
| `apiProtection` | `none` (default) or `secret-header` | See below. |
| `env` | `prod` for production | Turns on `RETAIN` and termination protection. Set by the GitLab deploy job. |

Every query Lambda setting, with the context key that sets it, is in
`contracts/query-settings.ts`.

### Frontend settings

| Where | Value |
|---|---|
| Backstage plugins | `app-config.yaml`: `rag.apiBaseUrl` (required) is the `QueryApiEndpoint` output. The backend plugin `@internal/plugin-rag-backend` checks the Backstage sign-in and forwards `/query` and `/feedback`. `rag.sharedSecret` (a Backstage secret) is sent as `x-rag-shared-secret` in API mode `secret-header`. Install guide: `frontend/packages/backstage-plugin-rag/README.md`. |
| Standalone app (local dev harness) | Build-time env `VITE_RAG_API_BASE_URL` = the `QueryApiEndpoint` output. The API must be in mode `none` and list the page's origin in context `allowedOrigins`; otherwise the browser gets 403. |

## Security posture

- Tokens live only in Secrets Manager.
- API mode `none` is the owner-accepted default (ADR-0019): `/query` and `/feedback` have no
  authentication ([what that means](system/system-map.md#read-this-first-access-and-status)). Mode `secret-header` (ADR-0020) accepts only
  requests that carry the shared secret the Backstage backend plugin sends. There is no IP allowlist and no per-user SSO.
- The org-wide daily question cap and the Spend stop bound cost (`docs/RUNBOOK.md`).
- The deploy needs no OpenSearch and no reranker credential: hybrid search and the optional Rerank step
  run under the query role's IAM grant.
