> **Archived 2026-11-18 (D-110).** Historical record: version 1 of design 57, dated 2026-11-18, rejected by the Codex review. Version 2 replaces it: `.scratch/architecture-review-2026-11/design-57-gitlab-group-discovery-v2.md`.

# Design 57: GitLab discovery by group, opt-in by `catalog-info.yaml`

Status: draft for adversarial review (2026-11-18). Not built. Owner asked for option 1 of 3
(group discovery + Backstage marker), with a Codex review before a decision.

## Problem

Today the deploy config names every GitLab project (`gitlabProjects`, CSV) and every Confluence
space. A project not on the list is never indexed (`ingestion/gitlab_export/gitlab_client.py`
module docstring: "No discover all projects", ADR-0010). The owner wants every repo that is in
Backstage, and Backstage's own marker is a `catalog-info.yaml` in the repo.

## The approval rule today, and after

ADR-0010 "Required control": before a source is enabled, a source owner attests that the selected
spaces or repos are approved for org-wide retrieval. Today the attestation is the explicit list.
After this change the attestation has 2 parts:

1. The **group owner** attests that the group (with its subgroups) holds only employee-readable
   projects. Recorded once per group in the deploy config comment and the data-flow inventory.
2. The **repo owner** opts a repo in by adding `rag.internal/rag-index: "true"` to the
   annotations of the `catalog-info.yaml` on its default branch: 1 line in the file the repo
   already keeps for Backstage, and a conscious act per repo.

The rule is unchanged ("index only employee-readable, owner-approved sources"); only who approves
and how changes. ADR-0010 gets a dated amendment, not a rewrite.

## Design

### Configuration

- New CDK context `gitlabGroups` (CSV of group full paths, e.g. `platform,teams/handbook`), next to
  `gitlabProjects`. At least 1 of the 2 must be non-empty; both may be set (explicit projects are
  indexed even without a marker, which keeps the dev proof `meridian/handbook` working).
- Env for the exporter: `GITLAB_GROUPS`. `infra/deployment-config.ts` validates and emits it.
- Opt-in is the annotation `rag.internal/rag-index: "true"` in the repo's `catalog-info.yaml`
  (owner decision, 2026-11-18). The file's presence alone does not opt in: a repo is in Backstage
  without being in the corpus until its owner adds the line. No mode switch; 1 behaviour.
- Any other value, a missing annotation, a missing file or a malformed file means "not indexed",
  logged once with the project path.

### Discovery (once per nightly run, before `list_changes`)

1. For each group: `GET /groups/{path}/projects?include_subgroups=true&archived=false&simple=true&with_shared=false&per_page=100`,
   paginated until a short page. Shared projects (`with_shared=false`) and archived projects are
   excluded. Forks are included only when they are in the group (they are then owned there).
2. Candidate set = discovered ∪ `gitlabProjects`.
3. Marker check: for a candidate whose HEAD moved since the last run, or which is new, read
   `GET /projects/{id}/repository/files/catalog-info.yaml?ref=<default branch>` (404 = no marker). For an unchanged project the stored result stands, so an unchanged
   project still costs the 2 calls it costs today. The file is parsed as YAML. The stdlib has no
   YAML parser: either the exporter adds `PyYAML` (a new Lambda dependency, owner must agree) or a
   20-line scanner reads `metadata.annotations` only; the reviewer should weigh both.
4. Indexed set = candidates whose annotation is `"true"`, plus the explicit `gitlabProjects`.

### State and withdrawal

- The sync state gains `discovered: {project_path: {id, marker: bool, seen_at}}`.
- A project that leaves the indexed set (archived, moved out of the group, marker removed,
  opted out, deleted) is a **confirmed withdrawal**: its stored objects are Tombstoned and its
  exact rows deleted, under the D-101 rule, in the same run.
- A project whose marker read fails (5xx, timeout) is **stale**: it keeps its documents, the run
  ends `partial: true`, `StaleProjects-gitlab` fires (D-74 unchanged).
- A group listing that fails (401, 403, 404, 5xx, truncated pagination) makes the GitLab source
  **unavailable**: nothing is Tombstoned, the lease is released, the watermark stays (as the 401
  path today). Confluence still runs (D-98).
- **Mass-withdrawal guard:** if the indexed set shrinks by more than `gitlabMaxDropPercent`
  (default 50) in 1 run, the run treats it as a listing failure (stale, alert
  `GitLabDiscoveryDropAlarm`), not as withdrawals. An operator confirms by re-running with
  `GITLAB_ACCEPT_DROP=1` (the same operator-action pattern as the pause).

### Keys and renames

Object keys hold the project path (`content.py` `s3_key_for`). A renamed or moved project is a
withdrawal of the old path and a fresh index of the new one (re-embedding cost once). The state
stores the project id, so the run logs "renamed A -> B" rather than 2 unrelated events. Changing
keys to ids is a one-way door (D-22 class) and is out of scope.

### Token

`read_api` is enough. The token identity must be a member of each configured group (a **group
access token** with role Reporter at the top group is the recommended identity, because its
visibility is exactly the group). A personal token sees whatever its user sees, including
subgroups with restricted membership; the deploy guide says so and names the group token.

### Observability

The source record gains `projectsDiscovered`, `projectsIndexed`, `projectsWithdrawn` per run,
printed in the run log and readable in the runbook's "what was indexed last night" step.

### Out of scope

Confluence (a space is the approval unit; no per-space marker). Backstage catalog API as a source
of truth (option 2). Indexing non-Markdown. Per-project path prefixes beyond today's.

## Failure modes to probe (for the reviewer)

- Pagination: a 100-project page followed by a 500 on page 2.
- A group path with a slash, or a group renamed between runs.
- A `catalog-info.yaml` that is a directory, a symlink, 2 MB, or not YAML.
- A project in 2 configured groups (parent and subgroup both listed).
- A project that is both explicit and discovered, then loses its marker.
- The mass-withdrawal guard masking a real, legitimate clean-up.
- A fork of an indexed project inside the group (duplicate content, 2 keys).
- Cost: N projects × 1 marker read only when HEAD moved; worst case first run N reads.
- Security: a project made employee-readable by group membership of the token user but not by
  policy; a marker added by a contributor who is not the owner.

## Decision record (if accepted)

- D-106 in `docs/decision-log.md`; ADR-0010 dated amendment ("approval has 2 parts"); ticket 57
  in `issues/`; `docs/deploy-to-a-new-aws-account.md` gains the group token step and the 2
  settings; `docs/system/data-flow-inventory.md` lists the group attestation; failure-modes rows
  D3.9–D3.12; runbook: the drop guard and the override.
