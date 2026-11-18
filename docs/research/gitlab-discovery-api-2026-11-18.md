# GitLab discovery API and Backstage annotation facts for design 57

We read these sources on 2026-11-18. They are primary sources only (docs.gitlab.com, backstage.io).
We read the pages through a fetch tool that summarises each page. So each quote is as the tool returned it.
Check a quote against the page before you cite it in an ADR (an architecture decision record).
We did not test anything against a live GitLab.
The impact labels are **confirms**, **changes** and **blocks**.

Design under test: version 1 of design 57, now archived at
[`docs/archive/designs/design-57-gitlab-group-discovery.md`](../archive/designs/design-57-gitlab-group-discovery.md) (D-110).
Version 2 replaces it: `.scratch/architecture-review-2026-11/design-57-gitlab-group-discovery-v2.md`.

## 1. `GET /groups/:id/projects`

Source: https://docs.gitlab.com/api/groups/ (List projects), read 2026-11-18.

| Fact | Quote | Impact on design 57 |
|---|---|---|
| `include_subgroups` default | "Include projects in subgroups of this group. Default is `false`." | Confirms: design sets it to `true` explicitly. |
| `with_shared` default | "Include projects shared to this group. Default is `true`." | Confirms: design sets `with_shared=false`. The default would add shared projects. |
| `archived` | "Limit by archived status." No default is stated on the page. | Confirms: `archived=false` is explicit, so no default is needed. |
| `simple` | "Return only limited fields for each project. This is a no-op without authentication where only simple fields are returned." | Confirms. The page does not list which fields remain. Verify that `id`, `path_with_namespace` and `default_branch` are in the simple set `[VERIFY]`. The marker read needs `default_branch`. |
| `min_access_level` | "Limit to projects where current user has at least the specified access level." | Confirms: not needed. Optional hardening. |
| Group path encoding | `id`: "The ID or [URL-encoded path](/api/rest/#namespaced-paths) of the group." REST page: "If using namespaced API requests, make sure that the `NAMESPACE/PROJECT_PATH` is URL-encoded." Example `GET /api/v4/projects/diaspora%2Fdiaspora`. | Changes: the design text writes `/groups/{path}/projects`. A path such as `teams/handbook` must be sent as `teams%2Fhandbook`. |

Pagination, source https://docs.gitlab.com/api/rest/ (read 2026-11-18):

| Fact | Quote | Impact |
|---|---|---|
| Default page size | "By default, this request returns 20 results at a time because the API results [are paginated]" (groups page). | Confirms: design passes `per_page=100`. |
| Max `per_page` | "Number of items to list per page (default: `20`, max: `100`)." | Confirms. |
| Method | "Offset-based pagination. The default method and available on all endpoints except the `users` endpoint." | Confirms: offset is the only documented method for this endpoint. |
| Keyset for group projects | "Keyset-based pagination is supported only for selected resources and ordering options:". The table lists Projects (`order_by=id`) and Groups (`order_by=name`, `sort=asc`, unauthenticated only). `GET /groups/:id/projects` is not listed. | Confirms: use offset. Keyset is not documented for this endpoint. |
| Offset cap | "There is a max offset allowed limit for offset pagination." The page gives no number. https://docs.gitlab.com/administration/instance_limits/ says "Default offset pagination limit: `50000`." and describes only Self-Managed. | Confirms with a caveat: 50,000 records at `per_page=100` is page 500. A group is far below that. The GitLab.com value is not stated `[VERIFY]`. |
| Last page signal | "Link headers are returned with each response." "Be sure to use these links instead of generating your own URLs." `x-next-page`: "The index of the next page." "if a query returns more than 10,000 records, GitLab doesn't return the following headers": `x-total`, `x-total-pages`, `rel="last"`. | Changes: "paginated until a short page" works, but the documented method is to follow the `Link rel="next"` URL and to stop when it is absent. Do not depend on `x-total`. A page of exactly 100 items must not end the loop. Treat a missing next link as the end, and a failed next request as a truncated listing. The design already does the latter. |
| Absent link on the last page | For keyset: "the `Link` header is absent and the resulting array is empty." The page does not say this for offset. `x-next-page` empty on the last page is not stated `[VERIFY]`. | Changes: a short page and an absent `rel="next"` are both safe stop signals. Prefer `rel="next"`. |

## 2. `GET` and `HEAD /projects/:id/repository/files/:file_path`

Source: https://docs.gitlab.com/api/repository_files/ and https://docs.gitlab.com/api/rest/troubleshooting/, read 2026-11-18.

| Fact | Quote | Impact |
|---|---|---|
| `file_path` encoding | "URL-encoded full path to the file, such as `lib%2Fclass%2Erb`." | Confirms: `catalog-info.yaml` needs no escaping. |
| `ref` required, accepts a branch | "Name of branch, tag, or commit. Use `HEAD` to automatically use the default branch." `ref` is marked required. | Changes: `ref=HEAD` resolves the default branch. The design can drop the `<default branch>` lookup and the dependency on `default_branch` from the simple listing. |
| `HEAD` form | "You can also use `HEAD` to fetch just file metadata." Headers: `X-Gitlab-Blob-Id`, `X-Gitlab-Commit-Id`, `X-Gitlab-Size`, `X-Gitlab-File-Name`. "`HEAD` requests do not count toward these limits." (the blob size limit.) | Changes (an option): a `HEAD` request returns the blob id. It can serve as a change gate for the marker file. The design can compare `X-Gitlab-Blob-Id` in place of a body download. A body read is still needed to parse annotations. |
| Missing file status | Not documented on the repository files page. The page has no 404 text. | Unverified. Likely 404, but the page does not say. Mark `[VERIFY]` and test on the dev project. |
| Project the token cannot read | Troubleshooting page: 404 "A resource couldn't be accessed." and "Resources a user can't access return 404 rather than 403" (as returned by the fetch tool: "the user isn't authorized to access the resource"). | Changes: a missing file and an unreadable project both return 404 in practice. The design says "404 = no marker". A project that the token lost access to would look like "no marker" and withdraw its documents. The project listing (which lists only readable projects) is the guard. The mass-withdrawal guard covers the bulk case. Add a rule: a 404 on a project that the listing just returned means "no marker"; a project absent from the listing means withdrawn. |
| Path is a directory | Not documented. | Unverified `[VERIFY]`. Design already treats any non-"true" outcome as "not indexed". Keep that rule. |
| Rate limit on this endpoint | "Repository files API requests (`GET /api/v4/projects/:id/repository/files/*`) for an IP address and file path" is "500 requests each minute." (https://docs.gitlab.com/user/gitlab_com/rate_limits/). Also: "For blobs larger than 10 MB, this endpoint has a rate limit of 5 requests per minute." | Confirms: per IP and file path, the same file name in N projects is N different paths? The limit key is "IP address and file path". The path string is the same (`catalog-info.yaml`) in every project, so 500 per minute for one NAT IP is the real cap on first-run marker reads `[VERIFY]` whether the key includes the project. Add throttle and `Retry-After` handling. |

## 3. Tokens

Sources: https://docs.gitlab.com/user/group/settings/group_access_tokens/, https://docs.gitlab.com/security/tokens/access_token_scopes/, https://docs.gitlab.com/user/profile/service_accounts/, https://docs.gitlab.com/user/profile/personal_access_tokens/. Read 2026-11-18.

| Fact | Quote | Impact |
|---|---|---|
| `read_api` | "Grants read access to the API for the token's scope." It is available to group tokens (scope list includes `api`, `read_api`, `read_repository`). | Confirms: `read_api` is enough for listing and file reads. |
| Tier on gitlab.com | "On GitLab.com, group access tokens require a Premium or Ultimate subscription" and "are not available during a trial." | **Blocks** if the company GitLab.com plan is Free. Changes the design sentence "a group access token ... is the recommended identity". Check the plan first. |
| Roles | "Select a role for the token." The page lists no roles. | Unverified for Reporter `[VERIFY]`. Reporter is enough to read files in the GitLab permission model, but this page does not say so. |
| Subgroups | Bot users are members of the group and "inherit membership in subgroups and projects." | Confirms: a top-group token reads subgroup projects through inheritance. |
| Restricted subgroup membership | The page does not address a subgroup with restricted membership. A bot with inherited membership is a member of every subgroup. | Changes: the design claim "a group token's visibility is exactly the group" is true. The claim "a personal token sees restricted subgroups, a group token does not" is not documented. A group token also sees the whole subtree. Reword. |
| Who creates a group token | Creating a token requires the Owner role for the group. | Changes: the deploy guide must name the Owner as the actor. |
| Expiry | "By default, the expiry date cannot be more than 365 days from today." "Personal, group, and project access tokens expire at midnight UTC on the expiry date." The 400-day limit is behind a feature flag, off by default. | Changes: a yearly rotation is mandatory. Add a rotation step to the runbook and an alarm or reminder. A 401 already makes GitLab unavailable (design), so an expired token is loud. |
| Service account alternative | "Tier: Free, Premium, Ultimate". "On GitLab.com, only top-level group Owners can create service accounts." Free: up to 100 service accounts per top-level group. Token expiry optional: "If you do not enter an expiry date, the expiry date is automatically set to 365 days later". A service account can hold "a different role in each group, subgroup, or project." | Changes: a service account with a personal access token (`read_api`) works on Free. It is the fallback if the plan has no group tokens. The design should name it as option B. Free-tier GA is stated as GitLab 18.11 `[VERIFY]` for the company instance. |
| Personal token | Not a service identity: it carries the user's reach and leaves with the user. Page: alternatives are CI/CD job tokens and project tokens. | Confirms the design advice against personal tokens. |

## 4. Rate limits on gitlab.com

Source: https://docs.gitlab.com/user/gitlab_com/rate_limits/, read 2026-11-18.

| Fact | Quote | Impact |
|---|---|---|
| In effect today | "Authenticated API traffic for a user" is "2,000 requests each minute." "These limits are in effect on GitLab.com today, and they continue to apply after rate limits by plan are introduced." | Confirms: 2,000 per minute per user. |
| Proposed plan limits | "The limits in this section are proposed and are not in effect yet." Free burst "100 each minute"; Premium "1,250 each minute"; Ultimate "2,000 each minute". "The new Premium and Ultimate limits are planned to take effect in January 2027," | Changes: a Free-plan identity could drop to 100 API requests per minute after the change. Design for the lower bound. |
| Throttle response | "GitLab responds with a `429 Too Many Requests` status code." "Throttled responses include a `Retry-After` header". Troubleshooting page: "Wait for the duration given in the Retry-After header before you retry." | Changes: add a rule that the client waits `Retry-After` on 429. The design has no 429 path. |
| Safe budget | Derived, not quoted: N projects x 3 calls. At 100 per minute, N=100 projects needs 300 calls and 3 minutes if paced. At 2,000 per minute the first run of 1,000 projects (about 1,000 marker reads plus 10 listing pages) fits in 1 minute. | Confirms the nightly cost. Pace to about 80 requests per minute to be safe under the lowest proposed limit. The hourly limit (5,000 Free, proposed) is not a constraint for N below about 1,500. |

## 5. Rename and move

Sources: https://docs.gitlab.com/api/rest/, https://docs.gitlab.com/user/project/repository/, https://docs.gitlab.com/user/project/working_with_projects/, read 2026-11-18.

| Fact | Quote | Impact |
|---|---|---|
| API redirect of old path | "use the endpoint specified in the `Location` header." Example body: "This resource has been moved permanently." "The API redirects only `GET` requests." For others "most endpoints return `405 Method Not Allowed`" so "use the project ID or the current path of the project." | Changes: a `GET` on the old path gets a redirect. The status code is not stated on the page (301 in a GitLab MR, not confirmed as shipped). The HTTP client must follow redirects for `GET`, or better, use the numeric `id` always. |
| Redirect lifetime | "The redirects are available as long as the original path is not claimed by another group, user, or project." | Changes: an old path can be reclaimed. A stored path must never be trusted as an identity. Use the id. |
| Advice | "API redirects might need to be followed explicitly." Update "Namespaced API calls that use the encoded path instead of the numeric namespace and project IDs." | Changes: the design should call `/projects/{id}/...` with the numeric id from the listing. It already stores the id. State that the id is the call key. |
| `id` stability | Not stated on any page read. The projects API page says "The ID or URL-encoded path of the project." Transfer: "The old project URL is redirected to the new project URL." | Unverified `[VERIFY]`. The design relies on "the id survives a rename or move" for the "renamed A -> B" log line. That is a log nicety only. No data decision depends on it, so the risk is low. Do not cite it as guaranteed. |

## 6. Backstage `catalog-info.yaml` annotations

Sources: https://backstage.io/docs/features/software-catalog/descriptor-format/, https://backstage.io/docs/features/software-catalog/extending-the-model/, https://backstage.io/docs/features/software-catalog/well-known-annotations/, https://backstage.io/docs/features/software-catalog/software-catalog-api/. Read 2026-11-18.

| Fact | Quote | Impact |
|---|---|---|
| Key format | "Keys have an optional prefix followed by a slash, and then the name part which is required." "The prefix must be a valid lowercase domain name if specified, at most 253 characters in total." "The name part must be sequences of `[a-zA-Z0-9]` separated by any of `[-_.]`, at most 63 characters in total." | Confirms: `rag-index` is a valid name part. |
| Is `rag.internal/rag-index` valid | The prefix rule is "a valid lowercase domain name". `rag.internal` is a syntactically valid domain name. The page does not require a public TLD. | Confirms (by the stated syntax; no run against the validator `[VERIFY]`). |
| Unknown annotations accepted | "There is a list of well-known annotations, but anybody is free to add more annotations as they see fit." "you are free to add additional ones." "This carries no risk or impact to other systems as long as you abide by the following naming rules." No registration needed. | Confirms. |
| Values | "Values can be of any length, but are limited to being strings." | Confirms: `"true"` must be a quoted string. An unquoted `true` in YAML is a boolean and the catalog rejects the entity `[VERIFY]`. The design writes `"true"`. Say why: unquoted `true` is invalid. |
| Prefix style | "Annotations for well-known third-party systems should ideally be prefixed with a domain". "Annotations that have no prefix at all, are considered local to your Backstage instance." "The `backstage.io` annotation prefix is reserved". Well-known examples use real vendor domains: `sonarqube.org/project-key`, `github.com/project-slug`. | Changes (a recommendation): the docs prefer a domain you own, which is `rag.<company-domain>/index`. `rag.internal/rag-index` is valid but `.internal` is not a domain the company owns. Either works technically. Pick one the owner controls. |
| Catalog query by annotation | "Each condition is either on the form `<key>`, or on the form `<key>=<value>`." The first form "asserts on the existence of a certain key (with any value)." Example family: `metadata.annotations.backstage.io/orphan=true`. `GET /entities/by-query` takes `limit` (default 20) and `cursor`, and `pageInfo.nextCursor`. | Confirms option 2 is possible: `GET /entities/by-query?filter=metadata.annotations.rag.internal/rag-index=true&filter=kind=component`. The tool inferred this from the general rule, not from an example `[VERIFY]`. Needs a catalog token and a path from the entity to the GitLab project (`backstage.io/source-location`). |

## Design sentences that must change

1. "`GET /groups/{path}/projects?...`": the path must be URL-encoded (`teams%2Fhandbook`).
2. "paginated until a short page": follow the `Link rel="next"` URL; an absent link ends the listing; do not use `x-total`; add 429 handling with `Retry-After`.
3. "read `GET /projects/{id}/repository/files/catalog-info.yaml?ref=<default branch>` (404 = no marker)": use `ref=HEAD`; say that 404 also means "no access"; use `HEAD` and `X-Gitlab-Blob-Id` as the change gate if wanted.
4. "A group access token with role Reporter at the top group is the recommended identity": it needs Premium or Ultimate on GitLab.com and an Owner to create it; add the service account (Free-tier capable) as the fallback.
5. "A personal token sees ... subgroups with restricted membership; ... group token ... visibility is exactly the group": a group token sees the whole subtree by inherited membership; do not claim it hides restricted subgroups.
6. Token section has no expiry rule: add "expires at most 365 days out, midnight UTC; rotate yearly; add to the runbook".
7. "The state stores the project id, so the run logs 'renamed A -> B'": say that the id is the API call key, that old paths redirect only for `GET` and only while unclaimed, and that id stability is not documented.
8. "Cost ... N reads": add the throttle budget (pace under 100 requests per minute) and the per-IP-and-path 500 per minute repository file limit.
9. "`rag.internal/rag-index`": valid by syntax; state that the prefix is a choice, and that `rag.<company-domain>/index` follows the Backstage advice of a domain prefix you own. Say the value must be a quoted string.
10. Option 2 note: the catalog can filter by annotation existence or value, with cursor pagination.
