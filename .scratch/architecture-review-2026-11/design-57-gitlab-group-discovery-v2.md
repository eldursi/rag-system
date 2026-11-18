# Design 57 v2: GitLab discovery by group, opt-in by annotation

Status: draft v2 for owner review (2026-11-18). Not built. Replaces
`design-57-gitlab-group-discovery.md` (v1, archived to `docs/archive/designs/` in D-110), which the Codex review rejected
(`.claude/reports/codex-design-57-review-2026-11-18.md`: 4 Blocker, 7 High, 5 Medium, 2 Low).
Facts about the GitLab API come from `docs/research/gitlab-discovery-api-2026-11-18.md`
("the research" below). A fact marked `[VERIFY]` is not confirmed by a primary source or a live run.

Owner decisions that stand:

- Discovery is by GitLab group.
- A repo opts in with the annotation `rag.internal/rag-index: "true"` in its `catalog-info.yaml`.
  The owner chose the annotation over the presence of a file.
- Simplicity first. Every decision states its alternatives, its evidence and why it wins.

Terms used below:

- **Candidate**: a project that a configured group lists this run.
- **Verdict**: what the run concludes from a candidate's `catalog-info.yaml`: `in`, `out` or `unknown`.
- **Inventory**: the stored list of candidates, keyed by GitLab's numeric project id.
- **Complete inventory**: a run that listed every configured group to the end and gave every
  candidate a verdict, inside the time limit.
- **Tombstone**: the engine deletes a document's object, its sidecar and its exact rows (D-101).
- **Stale**: a project the run could not read. It keeps all its documents and fires
  `StaleProjects-gitlab` (D-74).

---

## 1. Response to every finding

### 1.1 Codex findings

| ID | Finding (short) | Answer | What v2 does, or why not |
|---|---|---|---|
| B1 | The annotation is not a repo-owner attestation. A contributor can add it. Forks bypass approval. | Accepted | The approval is restated in section 3 as an ADR-0010 amendment. The group owner attests the group and runs a protected-branch policy. The system enforces what it can (default branch only, forks out, ids from the listing). The text says plainly that the system cannot prove who added the line. Forks are excluded (see M4). The recertification interval is open question Q4. |
| B2 | A 404 on the marker file does not prove a withdrawal. | Accepted | A 404 is "unknown". A project that was `in` and now gets a 404 is stale, not withdrawn (section 2.6, owner rule). Only a readable file whose annotation is not `"true"` is a confirmed opt-out. 401, 403, 429, 5xx, a timeout, a bad body, a file over the size limit, and a parse failure follow the same "unknown" rule. |
| B3 | Discovery runs before the D-96 time budget and can time out before the first checkpoint, forever. | Accepted in part | Accepted: discovery is non-destructive, bounded and loud. It has a ceiling of 500 candidates and a deadline (it stops when less than 600 s of Lambda time is left). A stopped discovery keeps the last inventory, withdraws nothing, and reports a stale scope. Rejected: a resumable discovery that saves pages and observations between runs. At the ceiling, discovery costs about 510 calls, about 2.5 minutes at 0.3 s a call (section 2.10). A second saved state machine for a phase that fits in 1 run adds failure states for no gain. Trigger to revisit: a `RAG_INGEST_PROJECT_STALE` line with scope `group:*` and reason `discovery deadline` on 2 runs in a row. |
| B4 | The drop guard keeps withdrawn content answerable. The env override `GITLAB_ACCEPT_DROP=1` is not reviewed. | Accepted in part | Accepted: the env override is gone. A large drop is accepted only by 1 reviewed, time-bound deployment setting `gitlabAcceptDrop` (section 2.8). The runbook says: for a sensitive withdrawal, set the urgent pause first, and confirm the KB job ended `COMPLETE` before resume. Rejected: storing an "expected inventory generation" in the setting. A generation counter changes on every run, so the state would be rewritten every run (that breaks I1, see M1). An operator cannot know the number before the run. The `until` date gives the same expiry. The change reference is the merge request that edits the deployment config; the setting also carries a required `reason`. |
| H1 | The state cannot detect a change in a project whose verdict is `out`. | Accepted in part | Accepted: the inventory is keyed by numeric project id and stores the marker file's blob id. One `HEAD` request per candidate returns the current blob id (research §2). An equal blob id means the verdict stands; a new one means the file is read again. Rejected: storing the HEAD SHA, the default branch and the group provenance. The cursor (`projects` in the manifest) already holds branch and SHA for indexed projects. The blob id is the change gate for the verdict. Withdrawal uses the union of all groups, so provenance decides nothing. Explicit projects come from the config each run, so they need no stored flag. |
| H2 | The manifest migration and the persistence seam are not specified. | Accepted in part | Accepted: manifest version 5 with an exact load rule for versions 2, 3 and 4, and 1 new engine field that carries the adapter's record into every checkpoint save (section 2.9). Rejected: a separate "first generation withdraws nothing" mechanism. After migration no project was indexed through a group, so the first inventory has nothing to withdraw. The "missing in 2 complete inventories" rule (section 2.7) already gives the "seen twice" protection for absences. |
| H3 | Short-page pagination is not GitLab's contract. | Accepted | Follow `Link rel="next"` (research §1). Stop only when the `Link` header is present without `next`, or when a page has fewer than 100 items and no `Link` header. A full page with no `Link` header, a repeated URL, a next URL on another host, or more pages than the ceiling allows makes the inventory incomplete. Order is pinned with `order_by=id&sort=asc` `[VERIFY]` that this endpoint accepts it. A project skipped because the list moved under the walk is covered by the 2-run rule. |
| H4 | A groups-only deployment cannot run. | Accepted | Every contract that changes is listed in section 2.11: CDK context, production config parser, deploy gate, context arguments, workflow activation, Lambda env, exporter `Config`, handler wiring, synth tests. |
| H5 | Group-token reach is not exactly the group. | Accepted | The token text is rewritten (section 2.5). A token sees its whole membership subtree, and it is not evidence of employee readability. Every repository call uses an id from this run's listing or a configured explicit project. The deploy guide adds a manual preflight check. Rejected: IP restrictions. The exporter Lambda is not in a VPC (`python-export-lambda.ts` has no VPC), so it has no fixed egress IP. A NAT gateway for a fixed IP costs about 35 USD a month `[VERIFY]` per AZ for 2 calls a day. |
| H6 | The cost estimate omits discovery calls and says "nightly". | Accepted in part | Accepted: a recost for 2 runs a day with the call formula, the rate limits and a candidate ceiling (section 2.10). Rejected for v2: sharing the discovery `HEAD` with the adapter's `head()`. It saves 2 calls per indexed project but changes the proven D-77 head path and depends on the header `X-Gitlab-Commit-Id` `[VERIFY]`. Trigger to revisit: a measured run over 50% of the 2,000-a-minute limit, or a Free plan when the plan limits start. |
| H7 | A group path rename has no recovery rule. | Accepted | Groups are configured by numeric id only (`gitlabGroups: [1234]`). A rename or a move of the group changes nothing. The deploy config comment and the data-flow inventory record the id, the path at attestation time and the date. |
| M1 | `seen_at` rewrites the manifest every run. | Accepted | No `seen_at`, no generation counter. The record changes only when a fact changes: a path, a verdict, a blob id, a `missing` flag. |
| M2 | YAML parsing and file size are not safe. | Accepted in part | Accepted: no hand-written YAML scanner. PyYAML `safe_load_all` is proposed as an owner decision, with the catalog API as the alternative (Q3). A marker file over 64 KiB is not read. A symlink, a directory, bad UTF-8, bad YAML or a non-mapping all give "unknown". Rejected: detecting duplicate keys. A duplicate key gives a writer no power a single key does not give: anyone who can write the file can write the line. The control is the branch policy, not the parser. |
| M3 | The project id must be the key. Deduplicate parent and subgroup. | Accepted | The inventory key is the numeric id. Candidates from 2 configured groups are deduplicated by id before any read. The drop guard counts ids, so a rename is not a withdrawal. Object keys keep the project path (out of scope, see 2.9). |
| M4 | Forks are a policy exception. | Accepted | A listed project with `forked_from_project` is not a candidate. Gap stated: GitLab may omit that field when the token cannot see the origin `[VERIFY]`. Such a fork is then treated as an ordinary project of the group, under the group owner's policy. |
| M5 | The counters do not connect to any contract. | Accepted | No new summary fields and no source-record fields. A discovery stop or a held drop is reported as a stale scope, so the existing alarm, `partial: true` and `NotifyIncomplete` paths apply. Each opt-in and each withdrawal writes 1 plain log line with the project id and path, for the audit. The runbook reads the inventory from the manifest. |
| L1 | "Nightly" is wrong. | Accepted | The text says "each scheduled run" (03:00 and 15:00 UTC, `SYNC_SCHEDULE_HOURS_UTC = [3, 15]`). |
| L2 | Make it smaller. | Accepted | Section 2.12 lists what v2 cuts. |

### 1.2 Research items marked "changes" or "blocks"

Numbers follow the research's closing list. Other table rows are added at the end.

| # | Research item | Answer | What v2 does, or why not |
|---|---|---|---|
| R1 | The group path must be URL-encoded. | Accepted, made moot | Groups are numeric ids (H7), so no path goes in a URL. |
| R2 | Follow `Link rel="next"`; add 429 with `Retry-After`. | Accepted in part | `Link` pagination: accepted (H3). 429: already done. `ingestion/common/retry.py` retries 429 and waits `Retry-After` up to 60 s, inside a 180 s budget a run. No new code. |
| R3 | Use `ref=HEAD`; a 404 also means "no access"; `HEAD` and `X-Gitlab-Blob-Id` can gate changes. | Accepted | `ref=HEAD` (no default-branch lookup for the marker). 404 = unknown (B2). `HEAD` with the blob id is the change gate (H1). |
| R4 | **Blocks**: group access tokens need Premium or Ultimate on GitLab.com; an Owner creates them. | Accepted | Section 2.5 names 2 token choices: a group access token on Premium or Ultimate, or a service account on Free. The plan is open question Q1. |
| R5 | A group token sees the whole subtree; do not claim it hides restricted subgroups. | Accepted | Reworded (H5). |
| R6 | Tokens expire at most 365 days out, at midnight UTC. | Accepted | The runbook gains a yearly rotation step. An expired token gives 401, which already fails the GitLab branch loudly (failure mode D3.1). An early-warning check is open question Q7. |
| R7 | Use the numeric id as the call key; old paths redirect only for `GET` and only while unclaimed; id stability is not documented. | Accepted | Discovered projects are called by id. The id is used only to deduplicate, to count drops and to keep a verdict. If an id ever changed, the effect is 1 withdrawal and 1 new index, which the drop guard counts. No data decision relies on id stability alone. |
| R8 | Add a throttle budget; the repository-files limit is 500 a minute per IP and path. | Accepted in part | The numbers are in section 2.10. Rejected for v2: a self-pacer at about 80 calls a minute. The limit in effect today is 2,000 a minute. The proposed Free limit of 100 a minute is "not in effect yet" (research §4). A pacer now makes every run slower for a limit that may not apply. Trigger: open question Q6. |
| R9 | `rag.internal` is valid, but the Backstage docs prefer a domain you own; the value must be the quoted string `"true"`. | Accepted as a proposal | The owner decides the prefix (Q2). The rule requires the string `"true"`. An unquoted `true` is a YAML boolean, so it does not opt in. |
| R10 | The Backstage catalog can filter by annotation. | Accepted as the alternative | It is option B in Q3. |
| R11 | `simple=true` may not return `default_branch` (research §1, `[VERIFY]`). | Accepted | v2 drops `simple=true`. The full listing returns `forked_from_project` (M4), which `simple` may not. The call count is the same. |
| R12 | Reporter role is not confirmed by the token page. | Accepted | The deploy guide says Reporter `[VERIFY]` and the preflight check proves file reads work. |

---

## 2. The v2 design

### 2.1 What changes, in 1 paragraph

Today the deploy config lists every GitLab project (`gitlabProjects`). After v2 the config can also
list GitLab groups by numeric id (`gitlabGroups`). On each scheduled run the exporter lists the
projects in those groups and reads each project's `catalog-info.yaml` on the default branch. A project
is indexed when the file holds the annotation `rag.internal/rag-index: "true"`. Projects in
`gitlabProjects` are still indexed without the annotation. Withdrawal of a group project happens only
after a complete inventory, and a large withdrawal waits for a reviewed setting.

### 2.2 Configuration

- `gitlabGroups`: a list of positive integers (GitLab group ids). Optional. Empty by default.
- `gitlabProjects`: unchanged (paths). The dev proof `meridian/handbook` keeps working.
- At least 1 of the 2 lists must be non-empty when GitLab is enabled.
- `gitlabAcceptDrop`: optional, see 2.8.
- Exporter env: `GITLAB_GROUPS` (CSV of ids) and `GITLAB_ACCEPT_DROP` (`<max>@<YYYY-MM-DD>`), both
  emitted by CDK from the reviewed deployment config. No env variable is meant for hand edits.

### 2.3 The annotation rule (1 rule)

The project is `in` when all of these hold:

1. `catalog-info.yaml` exists at the repository root on the default branch (`ref=HEAD`).
2. The file is at most 64 KiB, is UTF-8, and parses with `yaml.safe_load_all`.
3. At least 1 document in the file is a mapping whose `metadata.annotations` holds the key
   `rag.internal/rag-index` with the string value `"true"`.

The project is `out` when the file was read and parsed and rule 3 does not hold. This includes a
missing annotation, `"false"`, an unquoted `true`, or any other value.

Every other outcome is `unknown`. Section 2.6 says what `unknown` does.

Why the root file only: it is the Backstage default name and place. Other names (`catalog-info.yml`)
or paths are out of scope; a repo that uses them adds the root file to opt in.

### 2.4 Discovery, step by step (each scheduled run)

1. Load the sync state (manifest v5, section 2.9). Corrupt state stops the run, as today.
2. For each group id: `GET /groups/<id>/projects?include_subgroups=true&with_shared=false&archived=false&order_by=id&sort=asc&per_page=100`.
   Follow `Link rel="next"` (H3). The next URL must be on the configured GitLab host.
3. Drop forks (`forked_from_project` present). Deduplicate by `id`. More than 500 candidates makes the
   inventory incomplete (`MAX_DISCOVERED_PROJECTS = 500`).
4. For each candidate: `HEAD /projects/<id>/repository/files/catalog-info.yaml?ref=HEAD`.
   - 200 and the blob id equals the stored one: the stored verdict stands. No body read.
   - 200 and a new blob id: if `X-Gitlab-Size` is over 64 KiB, the verdict is `unknown`. Else
     `GET` the same path, decode the Base64 body, and apply the rule in 2.3.
   - Any other outcome after retries: `unknown`.
5. Stop discovery when the Lambda has less than 600 s left (`DISCOVERY_RESERVE_MS = 600_000`). The
   inventory is then incomplete.
6. Then the run continues with today's per-project sync (D-77, D-96) over the indexed set (2.6).
   Discovered projects are called by numeric id.

The engine passes `remaining_ms` to `list_changes` as a keyword argument; the Confluence adapter
ignores it.

### 2.5 Token choice

Both choices use scope `read_api`, role Reporter `[VERIFY]` that Reporter can read repository files,
and an expiry of at most 365 days. Both see every project in their membership subtree (research §3).
Token reach is never evidence that a project is employee-readable; the attestation is (section 3).

| GitLab.com plan | Identity | Who creates it | Notes |
|---|---|---|---|
| Premium or Ultimate | Group access token on the top configured group | A group Owner | The bot user inherits membership in subgroups. Not available in a trial. |
| Free | Service account, added to each configured group as Reporter, with a personal access token | A top-level group Owner | Free tier support is stated as GitLab 18.11 `[VERIFY]`. Up to 100 service accounts per top-level group. |

Not allowed: a personal token of a person. It carries that person's reach and leaves with them.

Preflight check, by hand, in the deploy guide (no code):

1. `GET /groups/<id>/projects?per_page=1` with the token returns 200.
2. `GET /personal_access_tokens/self` shows `read_api` and the expiry date `[VERIFY]` that this
   endpoint answers for group and service-account tokens.
3. `HEAD /projects/<id>/repository/files/catalog-info.yaml?ref=HEAD` on 1 known project returns 200.

### 2.6 Verdicts and the indexed set

| Stored verdict | This run | Result |
|---|---|---|
| none (new) | `in` | Indexed. Full tree walk (first sync of that project). |
| none (new) | `out` or `unknown` | Not indexed. Stored as `out` only when the verdict was `out`. |
| `out` | `in` | Indexed (opt-in). |
| `out` | `out` or `unknown` | Not indexed. Nothing to lose. |
| `in` | `in` | Indexed. |
| `in` | `out` | Confirmed opt-out. Withdrawn, subject to the drop guard (2.8). |
| `in` | `unknown` (404, 401, 403, 5xx, timeout, too big, bad YAML) | **Stale.** Keeps all documents. Reported in `stale_scopes` (D-74). |
| `in` | not listed (archived, moved out, deleted, made shared-only, access lost) | 1st complete inventory: flag `missing`, keep and sync as before. 2nd complete inventory in a row: withdrawn, subject to the drop guard. |

Indexed set = explicit projects (`gitlabProjects`) ∪ group projects with verdict `in`. A stale project
stays in the stored inventory as `in` and keeps its documents.

Opt-out guidance for repo owners (runbook): set the value to `"false"` or remove the line. Do not
delete the file. A deleted file gives a 404, so the project stays stale until an operator acts
(`docs/RUNBOOK.md` "Withdrawn content", D-101 path 1).

### 2.7 The complete-inventory barrier

A run builds a complete inventory only when all of these hold:

- Every configured group was listed to the end (2.4 step 2, H3 rules).
- The candidate count is at most 500.
- Every candidate got a verdict before the discovery deadline.

Only a complete inventory can withdraw a group project. When the inventory is incomplete:

- The run uses the stored inventory: every stored `in` project stays indexed and is synced as usual.
  New opt-ins wait for the next complete run.
- Nothing from a group is withdrawn. The stored inventory is not changed.
- The adapter reports 1 stale scope per affected group, `group:<id>`, with the reason (`listing
  failed`, `over 500 projects`, `discovery deadline`). This reuses D-74: 1
  `RAG_INGEST_PROJECT_STALE` line, `StaleProjects-gitlab` alarm, `partial: true`.
- When every scope is stale (for example a 401), the adapter raises `SourceUnavailable`, as today.

The `missing` rule: a project must be absent from 2 complete inventories in a row before it is
withdrawn. Offset pagination can skip a row when a project earlier in the list is deleted during the
walk (H3). A 1-run blip in token membership has the same effect. The rule costs a delay of 1 run
(12 hours) for a real removal.

### 2.8 The drop guard and its 1 reviewed setting

- A complete inventory computes W, the number of group projects it would withdraw (counted by id).
- Limit L = max(3, 20% of the group projects stored as `in`). Code constant, not a setting.
- When W > L, the run holds every withdrawal of this run. It reports the stale scope
  `group:drop-guard` with the reason `would withdraw W of N`. Withdrawals are held, not cancelled:
  the stored verdicts do not change, so the next run sees the same drop.
- The only release is the deployment setting `gitlabAcceptDrop`:

```json
"gitlabAcceptDrop": { "maxProjects": 40, "until": "2026-12-01", "reason": "MR !123: retire team-x repos" }
```

  The parser requires all 3 fields, an integer above 0, a date, and a non-empty reason. A run accepts
  W only when W ≤ `maxProjects` and the run starts before the end of `until` (UTC). The deployment
  config is reviewed in a merge request and deployed only from GitLab CI (D-87 notes that the deploy
  does not yet require a protected ref). After `until` the setting has no effect; the runbook says to
  remove it in the next change.
- Runbook for an intended large withdrawal:
  1. If the content must stop answering now, set the urgent pause (`docs/RUNBOOK.md` "Urgent
     withdrawal pause").
  2. Merge and deploy `gitlabAcceptDrop`.
  3. Wait for the next scheduled run, or start one.
  4. Confirm the KB ingestion job ended `COMPLETE` (D-101 path 4).
  5. Clear the pause. Remove the setting.

Why a guard at all: the common cause of a large drop is a lost token membership or a moved subgroup,
not a decision. Holding is reversible; a Tombstone is not.

Why max(3, 20%): normal change is 1 or 2 repos between runs. 3 keeps a small corpus from tripping on
1 clean-up. 20% catches a lost subgroup. The owner can change it (Q5).

### 2.9 State and migration

The GitLab manifest moves to version 5. It adds 1 key, `discovery`, absent when empty:

```json
"discovery": {
  "4101": {"path": "platform/runbooks", "in": true,  "blob": "9f2c…"},
  "4102": {"path": "platform/tools",    "in": false, "blob": "77ab…"},
  "4103": {"path": "platform/old",      "in": true,  "blob": "1c0d…", "missing": true}
}
```

- `blob` is `""` when the file was absent. `missing` is present only when true.
- Load rule: versions 2, 3 and 4 load with `discovery = {}`. Version 5 loads `discovery` and fails
  closed on a bad entry (an id that is not digits, a path that is not a string, `in` that is not a
  boolean). Everything else loads as today.
- Why a new version and not an optional key in v4: a rollback to today's code would read v4, not see
  `ALLOWED_PROJECTS` for the group projects, and Tombstone them all. Today's code refuses version 5
  (`SUPPORTED_MANIFEST_VERSIONS`), so a rollback stops the GitLab sync with `ExportErrorsAlarm`
  instead. A rollback across v5 therefore needs a roll forward.
- First run after the upgrade: a v4 manifest has no group projects. The first complete inventory
  can only add projects, so it cannot withdraw anything. Each new opt-in gets a full tree walk; D-96
  spreads a large first sync over several runs.
- Engine seam (1 field): `Changes.adapter_record` and `SyncState.adapter_record`. The engine copies
  the record from `Changes` into the state it saves at each checkpoint, and keeps the prior record
  when the adapter returns `None`. The record is saved with the first checkpoint, in the same write
  as that checkpoint's Tombstones. A crash before the save repeats the same decisions next run;
  the deletes are idempotent.
- I1 stays true: the record changes only when a path, verdict, blob id or `missing` flag changes.
- Object keys stay `gitlab/<path>/<file>` (`content.py` `s3_key_for`). A renamed project is 1
  Tombstone of the old path and 1 full index of the new path, as today. The drop guard does not
  count it, because the id is the same. Moving keys to ids is a one-way change and stays out of scope.

### 2.10 Cost and capacity (2 runs a day: 03:00 and 15:00 UTC)

Calls a run, added by discovery: `P + N + M`, where P = listing pages (N / 100, rounded up),
N = candidates (1 `HEAD` each), M = candidates whose marker blob changed (1 `GET` each). Each indexed
group project then costs the same as an explicit project today: 2 calls when unchanged (D-77).

Assumptions: 0.3 s a call `[VERIFY]` with `REPORT Duration` after the first live run; 512 MB Lambda
(`EXPORT_MEMORY_MB`); 0.0000166667 USD a GB-second in eu-west-1 `[VERIFY]`; 60 runs a month.

| N candidates | Calls a run (discovery) | Time a run | Lambda cost a month | Peak rate |
|---|---|---|---|---|
| 100 | about 103 | about 31 s | about 0.02 USD | about 200 a minute |
| 500 (ceiling) | about 510 | about 2.5 min | about 0.08 USD | about 200 a minute |
| 500, first run | about 1,010 (every file read once) | about 5 min | 1 run only | about 200 a minute |

- Rate limits (research §4): 2,000 a minute per user today; v2 peaks at about 200. The repository
  files limit is 500 a minute per IP and path `[VERIFY]` whether the key includes the project. The
  proposed Free limit of 100 a minute (planned, "not in effect yet") would make 500 candidates take
  about 5 minutes and trigger 429 retries. See Q6.
- Time: discovery at the ceiling ends with more than 10 of the 15 minutes left, so the D-96 budget
  still has room for fetches. The deadline in 2.4 step 5 bounds a slow GitLab.
- Storage: the `discovery` record is about 100 bytes a project, about 50 KB at 500. S3 cost is
  negligible; the state is rewritten only when a fact changes.
- The real cost of an opt-in is embedding the repo's Markdown. That cost is the same as adding the
  repo to `gitlabProjects` today. v2 changes who can add a repo, not the cost of one.

### 2.11 Every contract that changes (H4)

| Place | Change |
|---|---|
| `infra/deployment-config.ts` `parseDeploymentConfig` | Optional keys `gitlabGroups` (positive integers) and `gitlabAcceptDrop` (3 fields, validated). |
| `infra/deployment-config.ts` `assertDeployableProductionConfig` | "GitLab scope is configured" = `gitlabProjects` or `gitlabGroups` non-empty. |
| `infra/deployment-config.ts` `contextArguments` | Emit `gitlabGroups=<ids>` and `gitlabAcceptDrop=<max>@<date>` when set. |
| `infra/ingestion-stack.ts` | Read `gitlabGroups`. GitLab is enabled when projects or groups are set: `workflowActive`, `freshnessSources`, the `gitlab` branch. The dev seed condition also checks groups. |
| `infra/constructs/ingestion-construct.ts` | Env `GITLAB_GROUPS`, `GITLAB_ACCEPT_DROP`. `ALLOWED_PROJECTS` may be empty. |
| `ingestion/gitlab_export/config.py` | Projects or groups must be non-empty. Parse the ids and the accept value. |
| `ingestion/gitlab_export/handler.py` | Pass groups and accept value to the source and adapter. |
| `ingestion/gitlab_export/gitlab_client.py`, `ports.py` | `list_group_projects(group_id)` with `Link` pagination; `marker(project_id)` returning blob id and verdict; calls by id for discovered projects. Module docstring: "No discover all projects" becomes "only configured groups and projects". |
| `ingestion/gitlab_export/adapter.py` | Discovery, verdicts, barrier, drop guard, `missing` rule, indexed set. |
| `ingestion/gitlab_export/manifest.py` | Version 5, `discovery` key, load rule. |
| `ingestion/common/engine.py` | `adapter_record` on `Changes` and `SyncState`; `remaining_ms` passed to `list_changes`. |
| `ingestion/common/http.py` | Return headers already; add a `HEAD` helper. |
| Synth and unit tests | See section 4. |
| Docs | ADR-0010 amendment (section 3), D-106, deploy guide token step, data-flow inventory (group id, path, date, owner), runbook (opt-out, drop accept, rotation), failure modes D3.9 to D3.15. |

### 2.12 What v2 cuts from v1, and what it adds

Cut: `seen_at`; `GITLAB_ACCEPT_DROP=1`; the 3 run counters (`projectsDiscovered`, `projectsIndexed`,
`projectsWithdrawn`); `GitLabDiscoveryDropAlarm` (the stale alarm carries it); the 20-line YAML
scanner option; group paths in config; the default-branch lookup for the marker; short-page
pagination; "404 = no marker"; forks in scope; the "renamed A -> B" log promise.

Added: id-keyed inventory with blob ids; the complete-inventory barrier; the 2-run `missing` rule;
1 reviewed, time-bound accept setting; a 500-candidate ceiling and a discovery deadline; manifest
v5; 1 engine field; the token table for Free and Premium.

---

## 3. Who approves a repo (answer to B1): ADR-0010 amendment text

Proposed text, to append to `docs/adr/0010-index-only-employee-readable-corpus.md`:

> ## Amendment - 2026-11-xx - GitLab discovery by group (D-106)
>
> The decision stands. For GitLab, the source-owner attestation moves from a list of projects to a
> list of groups.
>
> - **The group owner attests the group.** For each group id in `gitlabGroups`, a group Owner
>   records that every project in the group and its subgroups may be read by every employee. The
>   record names the group id, its path on that date, the date and the owner. It lives in
>   `docs/system/data-flow-inventory.md`. The owner renews it every <interval, Q4>.
> - **The annotation is a request, not an attestation.** A repo enters the corpus when its
>   `catalog-info.yaml` holds `rag.internal/rag-index: "true"` on the default branch. The system
>   cannot prove who added that line. Git author fields are written by the committer and prove
>   nothing, and reading them costs an extra call per change. The approval therefore rests on the
>   group owner's branch policy.
> - **What the system enforces.** It reads the annotation from the default branch only (`ref=HEAD`).
>   It reads only projects that a configured group lists, plus `gitlabProjects`. It excludes
>   projects shared into the group and forks. It treats an unreadable file as "unknown" and never
>   withdraws on it. It holds a large withdrawal until a reviewed setting allows it.
> - **What stays a policy (the group owner's duty).** The default branch of every project in the
>   group is protected: only Maintainers may merge or push. On Premium or Ultimate, a `CODEOWNERS`
>   rule names the group owner (or a named owners group) for `catalog-info.yaml`, and the protected
>   branch requires Code Owner approval. Code Owner approval is a Premium feature `[VERIFY]`
>   (https://docs.gitlab.com/user/project/codeowners/); on Free the Maintainer-only rule is the whole
>   control. The owner grants the Maintainer role only to people who may approve corpus content.
> - **Residual risk.** A Maintainer of any project in the group can opt that project in. A person
>   who can create a project in the group can create one that opts in. Both are inside the group
>   owner's attestation: the owner attests that everything in the group is employee-readable, so an
>   opt-in exposes nothing that the attestation excludes. The annotation controls what is useful to
>   index, and the attestation controls what is safe to index.
> - **Explicit projects** (`gitlabProjects`) keep the per-project attestation of the original text.

---

## 4. Failure modes and tests

### 4.1 New rows for `docs/system/failure-modes.md`, section D3

| # | Failure | Blast radius | Detection | Probe | Gap |
|---|---|---|---|---|---|
| D3.9 | A group listing fails (401, 403, 404, 5xx, a page fails, a full page has no `Link`, a loop, a foreign host). The inventory is incomplete: stored `in` projects stay and sync, nothing is withdrawn, new opt-ins wait. | Opt-ins and opt-outs wait 1 run or more. | `RAG_INGEST_PROJECT_STALE` scope `group:<id>`, `StaleProjects-gitlab`, `partial: true`. | Configure a group id that does not exist next to a real one; run R5. | none |
| D3.10 | A marker read on an `in` project gives 404 or another error. The project is stale and keeps its documents. | That project's old content keeps answering. | `StaleProjects-gitlab`. | Delete `catalog-info.yaml` in a test project that is `in`; run R5. | Repeated 404 is an operator step (D-101 path 1). |
| D3.11 | A project leaves the listing (archived, moved out, deleted, access lost). | 1 run: flagged `missing`, still indexed. 2nd complete run: withdrawn. | Plain log line per withdrawal. | Archive a test project; run R5 twice. | none |
| D3.12 | A complete inventory would withdraw more than max(3, 20%). All withdrawals of the run are held. | Withdrawn content keeps answering until a reviewed accept, or the pause. | Stale scope `group:drop-guard`, `StaleProjects-gitlab`. | Remove the token from a subgroup holding 4 opted-in test projects; run R5 twice. | none |
| D3.13 | More than 500 candidates, or the discovery deadline is reached. The inventory is incomplete. | As D3.9, every run until fixed. | Stale scope reason `over 500 projects` or `discovery deadline`. | Unit test only (fake source). | Next step is a resumable discovery (B3 trigger). |
| D3.14 | A contributor adds the annotation to a project in the group. | The project's Markdown enters the corpus at the next run. | Plain log line per opt-in. | Policy probe: try to push the annotation to the default branch as a Developer; expect a refusal. | Policy, not code (section 3). |
| D3.15 | A rollback to code before manifest v5. | GitLab sync stops; nothing is Tombstoned. | `ExportErrorsAlarm`, `NotifyFailure`. | Unit test: today's loader refuses a v5 manifest. | Roll forward to recover. |

### 4.2 Tests v2 needs (unit tests with fakes, plus synth)

Discovery and pagination (`ingestion/tests/test_group_discovery.py`):

1. A 2-page listing linked by `Link rel="next"` gives every project once.
2. A final page of exactly 100 items with a `Link` header without `next` ends the listing.
3. A full page with no `Link` header makes the inventory incomplete.
4. A page-2 failure after retries makes the inventory incomplete; nothing is withdrawn.
5. A repeated next URL and a next URL on another host make the inventory incomplete.
6. A project listed under a parent group and a subgroup, both configured, is read once.
7. A fork is not a candidate.
8. 501 candidates make the inventory incomplete.
9. The deadline stops discovery; the stored inventory is unchanged; the stale scope names the reason.

Verdicts (`test_group_discovery.py`):

10. Each row of the table in 2.6, one test per row.
11. The rule in 2.3: `"true"` → `in`; unquoted `true`, `"True"`, `"yes"`, missing key → `out`;
    a second YAML document with `"true"` → `in`; a non-mapping, bad YAML, bad UTF-8 → `unknown`.
12. A file over 64 KiB (by `X-Gitlab-Size`) is not downloaded and gives `unknown`.
13. An equal blob id means no `GET`.

Barrier, `missing` and drop guard (`test_group_withdrawal.py`):

14. A project absent once is flagged `missing` and kept; absent twice, it is Tombstoned with its
    exact rows.
15. A project absent once, then listed again, loses the flag and is kept.
16. W > L holds every withdrawal; stored verdicts unchanged; the stale scope is reported.
17. A valid `GITLAB_ACCEPT_DROP` with W ≤ max releases them; an expired date or W > max does not.
18. A rename (same id, new path) is not counted as a withdrawal; old keys are Tombstoned, new path
    walked.
19. An explicit project that is also discovered and turns `out` stays indexed.

State (`test_manifest.py` additions):

20. v2, v3 and v4 manifests load with an empty `discovery`; v5 round-trips byte for byte.
21. A malformed `discovery` entry fails closed.
22. A run with no discovery change writes no state (I1).
23. The engine carries `adapter_record` through every checkpoint and keeps the prior one on `None`.

Infra (`tests/` synth and config tests):

24. A groups-only deployment config parses, passes the deploy gate, emits the context arguments, and
    synthesizes the `gitlab` branch with `GITLAB_GROUPS` set and `ALLOWED_PROJECTS` empty.
25. `gitlabGroups` with a non-integer, and `gitlabAcceptDrop` with a missing field, are refused.

---

## 5. Open questions for the owner

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | Which GitLab.com plan does the company have? | Premium/Ultimate: group access token, and Code Owner approval is available. Free: service account, and the branch rule is Maintainer-only. | Check the plan first. It decides the token and the strength of the B1 policy. Use the group access token on Premium or Ultimate; the service account on Free. |
| Q2 | Keep the prefix `rag.internal/rag-index`? | Keep it. Or `rag.<company-domain>/index`, which follows the Backstage advice of a domain you own. | Keep `rag.internal/rag-index` unless the company's Backstage already uses a company-domain prefix. ICANN reserved `.internal` for private use in 2024 `[VERIFY]`, so no outside party can own it. The prefix is a choice, not a safety issue. |
| Q3 | How to read the YAML? | A: PyYAML 6.0.3, pure Python, about 248 KB of source in 17 modules (measured on the local install), `safe_load_all` only, no C extension. The exporter has no build step (`python-export-lambda.ts` `Code.fromAsset`), so the code is vendored under `ingestion/` with its licence and a pinned version. B: the Backstage catalog API (`GET /api/catalog/entities/by-query?filter=metadata.annotations.rag.internal/rag-index=true`), JSON only. B needs a Backstage token, network reach from the Lambda to Backstage, and a map from each entity to its GitLab project (`backstage.io/source-location`). | A, vendored. It is 1 new dependency of known size, stdlib-compatible, and it keeps GitLab the only source of truth. B is a larger design (it was option 2). |
| Q4 | How often does a group owner renew the attestation? | 6 months, 12 months, or at each change of group membership. | 12 months, at the same time as the yearly token rotation (R6). This also closes the period that the ADR-0010 amendment of 2026-11-18 left open for ticket 33. |
| Q5 | Is the drop limit max(3, 20%) right? | A fixed count; a percent; both. | max(3, 20%). Review after 3 months of logs. |
| Q6 | Add a self-pacer before the Free plan limits start (planned January 2027)? | Now; at the first 429; never. | Only if Q1 says Free. Then measure the first live runs, and add a pacer before January 2027 if a run nears 100 calls a minute. |
| Q7 | Add a token-expiry warning in code? | Runbook and calendar reminder only. Or 1 call a run to `GET /personal_access_tokens/self` and a log line 30 days before expiry. | Runbook and reminder. An expired token already fails loudly (D3.1). Add the check only if a rotation is missed once. |
| Q8 | Should an archived project leave the corpus? | Yes (`archived=false`, as v1). No (index archived projects too). | Yes. Archiving marks a repo as retired, and its docs can mislead. The 2-run rule and the drop guard still apply. |
| Q9 | Check in code that the default branch is protected? | No (policy only). Yes: 1 call `GET /projects/<id>/protected_branches/<branch>` when a marker changes; an unprotected branch gives `out`. | No for v2. GitLab protects the default branch by default `[VERIFY]`, and the attestation renewal (Q4) checks it. Revisit if a renewal finds an unprotected branch. |

## Decision record (if accepted)

D-106 in `docs/decision-log.md`. ADR-0010 amendment (section 3). Ticket 57. Deploy guide: the token
table and the preflight check. `docs/system/data-flow-inventory.md`: the group attestation record.
Failure modes D3.9 to D3.15. Runbook: opt-out guidance, the accept setting, the yearly rotation.
