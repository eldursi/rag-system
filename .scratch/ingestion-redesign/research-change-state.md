# Research: change detection and sync state

Written 2026-12-03. Input: `requirements.md` (sections 1, 2.2 to 2.7, 4, 5, 7).
Scope: how to detect changes and keep sync state for GitLab and Confluence into a Bedrock KB (S3 data source).
Rules used: short sentences, digits, `[VERIFY]` marks a claim that no source I read proves.
Method: AWS docs through the AWS MCP search and read tools, vendor docs through WebFetch, LangChain source from GitHub,
the Confluence v2 OpenAPI file (`dac-static.atlassian.com`) parsed locally. Nothing was run against a live system.

## 0. Summary in 8 lines

1. The KB sync is itself a "compare the bucket with the index" job. Our sync can do the same one step earlier: compare the source with the bucket.
2. A listing of the bucket is cheap. 20,000 objects are 20 `ListObjectsV2` calls. A `HEAD` per document costs $0.0004 per 1,000 (us-east-1). Request count is not a cost driver.
3. The biggest saving is not fewer S3 calls. It is that every document converges alone, so the claim, the in-flight keys and the repair go.
4. Confluence needs no stored version at all. The metadata file can be rebuilt from the listing, so its listed ETag says "unchanged".
5. GitLab needs one stored value per document (the blob id). Put it on the metadata object as user metadata and read it with `HEAD`, only when a tree walk needs it.
6. Counters for failed and held-back documents are sparse (a few items), so a few DynamoDB items beat S3 objects for them.
7. No webhook, no S3 Metadata table, no S3 Inventory, no checksum listing helps. Evidence is in section 1.
8. Recommendation: design A (section 2). Fallback B if the owner wants no DynamoDB state. Reject C and D.

## 1. Findings per area

### 1.1 Bedrock KB S3 data source: incremental sync

Facts from the docs:
- Sync is incremental. It processes only added, modified or deleted documents. No change: skipped. Content or metadata change: re-parse, re-chunk, re-embed, re-index. Deleted object: removed from the vector store.
  https://docs.aws.amazon.com/bedrock/latest/userguide/kb-data-source-sync-ingest.html
- Metadata-only optimization. If only `.metadata.json` files change (no content file, not CSV, no custom transformation Lambda), Bedrock reads the stored vectors, merges the new metadata and writes them back. It skips the embedding model.
  Same page. The Japanese and other language copies of the page carry the same text.
- A sync "scans each document in the connected data source and verifies whether it has already been indexed".
  https://docs.aws.amazon.com/bedrock/latest/userguide/kb-direct-ingestion.html
- Job statistics separate the cases: `numberOfDocumentsScanned` (new, updated and unchanged), `numberOfDocumentsSkipped`, `numberOfModifiedDocumentsIndexed`, `numberOfMetadataDocumentsModified`, `numberOfMetadataDocumentsScanned`, `numberOfDocumentsDeleted`, `numberOfDocumentsFailed`.
  https://docs.aws.amazon.com/aws-sdk-php/v3/api/api-bedrock-agent-2023-06-05.html (type `IngestionJobStatistics`)
- The metadata file must share the file name and extension of its document plus `.metadata.json`, in the same folder, or it is ignored. The S3 connector page states a 10 KB limit for the file. Our 1 KB limit comes from S3 Vectors (RQ-44).
  https://docs.aws.amazon.com/bedrock/latest/userguide/s3-data-source-connector.html
- Limits: 1 job per data source, 1 per KB, 5 per account. `StartIngestionJob` is 0.1 request a second.
  https://aws.amazon.com/blogs/machine-learning/build-and-deploy-an-automatic-sync-solution-for-amazon-bedrock-knowledge-bases/

Not documented (all `[VERIFY]`, section 4 has the live test):
- How a change is detected: ETag, LastModified or a checksum. I found no page that says it. The re:Post threads on this topic returned HTTP 403 to me.
- Whether a rewrite of identical bytes (same ETag, new LastModified) causes re-embedding. If the test is LastModified, a body rewrite costs an embedding call.
- Any guidance on metadata-file changes beyond the metadata-only optimization above. A search snippet quotes an AWS support answer that a metadata change also syncs the content file. The official page says the opposite for the optimization case. Treat the snippet as unproven.
- How a deletion is found: the page says deleted documents are removed. It does not say how. A scan of the data source against the index is the likely way.
- The per-file size limit. A tutorial says 50 MB (https://docs.aws.amazon.com/fsx/latest/ONTAPGuide/tutorial-build-rag-with-bedrock.html). That answers RQ-34 only in part: the 1 MB cap is then our own choice. `[VERIFY]` on the Bedrock quotas page, row "Ingestion job file size".

Consequence for design: keep a write gate so unchanged bytes are never written (RQ-18). That is safe under every answer to the open question.

### 1.2 GitLab REST API

- Repository tree: `GET /projects/:id/repository/tree` with `recursive`, `ref`, `path`, `per_page`, `pagination=keyset`, `page_token` ("tree record ID at which to fetch the next page"). The default `per_page` is 20. The page states no maximum and no limit for recursive trees. Fields: `id`, `name`, `type`, `path`, `mode`.
  https://docs.gitlab.com/api/repositories/
  - The page does not say `id` is the blob SHA. The examples show SHA-like values. `[VERIFY]` against `X-Gitlab-Blob-Id`.
  - `ref` is documented as "branch or tag". A commit SHA is `[VERIFY]`.
  - Keyset pagination for the tree is listed as supported. `recursive=true` with keyset is `[VERIFY]`.
  - The sort order of a recursive tree is not stated. Git's own order for a recursive listing equals the byte order of full paths, which is also S3 key order. `[VERIFY]`.
  - `with_last_commit` (added in 19.3) cannot be combined with `recursive`.
- Compare: `GET /projects/:id/repository/compare?from=&to=&straight=true`. Each diff has `old_path`, `new_path`, `new_file`, `renamed_file`, `deleted_file`, `collapsed`, `too_large`. `compare_timeout: true` means "the `diffs` array might be incomplete". A Gitaly timeout gives 503 with `Retry-After`. The page states no file-count limit. The 500-path guard in RQ-15 is ours.
  Same URL.
- Single file: `GET /projects/:id/repository/files/:path?ref=` returns `blob_id`, `last_commit_id`, `content_sha256`. A `HEAD` call returns the same as `X-Gitlab-*` headers. Files API limit: 500 requests a minute per IP and file path; blobs over 10 MB: 5 a minute.
  https://docs.gitlab.com/api/repository_files/ and https://docs.gitlab.com/user/gitlab_com/rate_limits/
- Single branch: `GET /projects/:id/repository/branches/:branch` returns `commit.id` and `default`.
  https://docs.gitlab.com/api/branches/
- Commits since a date: `GET .../repository/commits?since=&ref_name=`. No total count header. Not useful here: compare by SHA is exact, a date is not.
  https://docs.gitlab.com/api/commits/
- Conditional requests: the REST pages, the commits page and the repository pages say nothing about `ETag`, `If-None-Match` or 304. Unproven, so not usable. `[VERIFY]` with 1 live call and a look at the response headers.
  https://docs.gitlab.com/api/rest/
- Project list: `GET /projects?last_activity_after=` exists, but "`last_activity_at` can be out of date by up to one hour" (updates at most once an hour). It is not a safe gate. It also lists projects outside the allowlist (RQ-1).
  https://docs.gitlab.com/api/projects/
- Webhooks: 100 per project and 50 per group. A per-minute call cap is shared per top-level namespace and disabled when exceeded. System hooks are for administrators (500 calls a minute per organization). The importer token has `read_api` only (RQ-12), and a hook needs a maintainer to register it on each of about 960 projects. Reject.
  https://docs.gitlab.com/user/gitlab_com/
- Rate limits on gitlab.com: the page lists Premium 15,000 an hour and 1,250 a minute per user, Ultimate 25,000 and 2,000, but marks them "proposed, not yet in effect". Today: 2,000 a minute per user for authenticated API traffic. `Retry-After` is in seconds on 429. Some limits are not shown in headers. A 200 a minute rate (RQ-66) equals 12,000 an hour: under the Premium proposal.
  https://docs.gitlab.com/user/gitlab_com/rate_limits/

### 1.3 Confluence Cloud REST v2

Read from the OpenAPI file https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json (the HTML reference page was cut off).
- `GET /spaces/{id}/pages`: parameters `depth` (all, root), `sort`, `status` (array of `current`, `archived`, `deleted`, `trashed`; default current and archived), `title`, `body-format`, `cursor`, `limit` (default 25, maximum 250). Next page: the `Link` response header.
- `sort` values: `id`, `created-date`, `modified-date`, `title`, each with `-` for descending. So a space can be read newest-first.
- Each list item (`PageBulk`) has `id`, `status`, `title`, `spaceId`, `parentId`, `authorId`, `createdAt`, `version` and `_links`. `version` has `number`, `createdAt`, `message`, `minorEdit`, `authorId`. So the listing gives the version and the edit time without a body. `[VERIFY]` that `_links.webui` and `version` are present when `body-format` is absent.
- Labels: `GET /spaces/{id}/labels`, `GET /labels/{id}/pages?space-id=` (list pages with one label, maximum 250 a page), `GET /pages/{id}/labels`. There is no label filter on the page list. So RQ-31 costs a few calls per space, as it does now.
- No filter on a modified date in v2. Only `sort`. The v1 CQL search has `lastmodified`, but it is a separate API with its own rules.
- Label change and version: a label change does not create a page version (Atlassian's own suggestion CONFCLOUD-20221 asks for label changes in page history, so they are not there today). Whether `modified-date` order moves on a label change is unknown. `[VERIFY]` with 1 live test. RQ-31 already treats a label change as invisible to the version.
  https://jira.atlassian.com/browse/CONFCLOUD-20221
- Trashed and archived pages: `status=current` hides them. A page that is trashed or archived leaves the current list, so a full listing sees it as removed (RQ-6, RQ-25).
- Webhooks: Confluence Cloud events exist for Forge apps (`avi:confluence:updated:page`, `trashed`, `deleted`, `moved`, and `added:label`, `removed:label`) and need an installed app and content scopes. Delivery guarantees are not stated. No admin-registered webhook for Cloud was found; the pages I found for admin webhooks are Data Center and Server. Reject: a new component, and it still needs a full reconcile for missed events.
  https://developer.atlassian.com/platform/forge/events-reference/confluence/
- Audit API: the page I found shows `confluence_page_created` as an action and no page-deleted action. Reject as a change feed. `[VERIFY]` only if the owner wants it.
  https://developer.atlassian.com/cloud/admin/audit-log/rest/intro/
- Rate limits: points-based quotas start 2026-03-02 for Forge, Connect and OAuth 3LO apps (65,000 points an hour in the global pool). "API token-based traffic is not affected" and stays under burst limits. Each GET costs at least 1 point. 429 has `Retry-After`. The page names ETags among ways to reduce use. The v2 OpenAPI has no conditional parameter. `[VERIFY]`.
  https://developer.atlassian.com/cloud/confluence/rate-limiting/

### 1.4 S3 options for state

- Listing: `ListObjectsV2` returns `Key`, `ETag`, `Size`, `LastModified`, `StorageClass`, `ChecksumAlgorithm`, `ChecksumType`. It returns no user metadata, no tags and no checksum value. Up to 1,000 keys a call, in key order. `start-after` lets a call resume.
  https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html
- ETag: an MD5 of the data only for a single PUT with SSE-S3 or no encryption. Not for SSE-KMS, SSE-C, multipart or copy of such objects. So the trick "ETag equals MD5 of the bytes we expect" holds only while the corpus bucket stays on SSE-S3 and bodies go in 1 PUT. An architecture test must pin this.
  https://docs.aws.amazon.com/sdk-for-kotlin/api/latest/s3/aws.sdk.kotlin.services.s3.model/-object/-builder/e-tag.html (the `ETag` field text)
- Checksums: S3 can store CRC64NVME, CRC32, CRC32C, SHA-1, SHA-256, MD5 and others per object. Only `HeadObject` and `GetObjectAttributes` return the value. No listing returns it. A SHA-256 sent on the PUT works under KMS too.
  https://docs.aws.amazon.com/AmazonS3/latest/userguide/checking-object-integrity.html
- User-defined metadata: set at PUT, 2 KB in total, cannot change without a copy. `HeadObject` reads it. Tags: up to 10 per object, changeable without a rewrite, read per object, not in a listing.
  https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingMetadata.html
- Conditional writes: `If-None-Match: *` (create only) and `If-Match: <etag>` (overwrite only if unchanged) on `PutObject`, `CopyObject`, `CompleteMultipartUpload`. The first of several writers wins; others get 412. A concurrent delete gives 409 or 404. Conditional delete with `If-Match` is documented elsewhere (checked in `requirements.md` section 5).
  https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html
- Consistency: S3 is strongly consistent for GET, PUT, LIST, HEAD and tag and metadata reads. A listing right after a write shows it.
  https://docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html
- S3 Metadata tables: the journal table has `key`, `e_tag`, `last_modified_date`, `object_tags`, `user_metadata`, `checksum_algorithm` (no value), `record_type`. It is eventually consistent. The live inventory table is usually within 1 hour after backfill. Tables live in an AWS managed table bucket and need the Glue/Lake Formation link and a query engine such as Athena. Price example: $0.30 per million updates (US West Oregon page example).
  https://docs.aws.amazon.com/AmazonS3/latest/userguide/metadata-tables-overview.html and `.../metadata-tables-schema.html` and https://aws.amazon.com/s3/pricing/
  Verdict: it does expose user metadata, but it adds 3 services and up to 1 hour of lag to replace about 20 `LIST` calls. Reject.
- S3 Inventory: daily or weekly, first report up to 48 hours. Reject.
  https://docs.aws.amazon.com/AmazonS3/latest/userguide/storage-inventory.html
- Request speed: at least 3,500 PUT/COPY/POST/DELETE and 5,500 GET/HEAD a second per partitioned prefix.
  https://repost.aws/knowledge-center/s3-object-key-naming-pattern
- Request prices (us-east-1, from the pricing page examples): GET $0.0004 per 1,000. LIST is billed at the PUT rate (about $0.005 per 1,000 `[VERIFY]`, the page gives no figure). DELETE is free. The page has no eu-west-1 figures `[VERIFY]`. At 10,000 documents: 10,000 `HEAD` is about $0.004. 20 `LIST` calls are about $0.0001. A first sync of 20,000 PUTs is about $0.10.

### 1.5 Prior art

| System | State it keeps | Delete rule | What to learn |
|---|---|---|---|
| LangChain `index()` + `RecordManager` | 1 record per document: key = hash of content and metadata, namespace, `group_id` (source id), `updated_at`. Written after the vector store write. | `incremental`: delete records of seen source ids not updated since the run start. `full`: delete all not seen. `scoped_full`: same, but only for seen sources. | A separate state store can drift from the store it describes ("writing to record manager succeeds, but corresponding writing to VectorStore fails"). It needs a server clock that only moves forward. The hash covers content and metadata: the same 2 gates as RQ-18. |
| LlamaIndex `IngestionPipeline` + docstore | Map `doc_id` to document hash. A repeated `doc_id` with a changed hash is re-processed and upserted. | Not on the page I read. `[VERIFY]` | Same shape as C below. State lives wherever the docstore lives. |
| Airbyte incremental append + deduped | A cursor per stream, kept as sync state. Final table keeps the newest row per primary key. | Only if the source emits delete records. | "Changes that don't update the cursor field may be missed." That is the Confluence label problem: no version bump. |
| Amazon Q Business connectors | None of its own. The crawl "compares the checksum of the document against the Amazon Q index" and marks each document add, modify, delete or `UNMODIFIED`. | By the same compare. | The destination is the state. Supports design A. The crawl reads full content to get a checksum. We avoid that with the source version. |
| Kendra connectors | Source change tracking for "new, modified, deleted" syncs ("can use your data source's mechanism for tracking content changes"). A forced full crawl is the fallback. | By the source mechanism. | Even AWS keeps a full-crawl fallback. |
| Bedrock KB S3 sync | None visible to us. It scans the data source against what is indexed. | A missing object is removed. | Our import is the same pattern one step earlier. |

URLs: https://github.com/langchain-ai/langchain/blob/master/libs/core/langchain_core/indexing/base.py and `.../api.py`; https://developers.llamaindex.ai/python/framework/module_guides/loading/ingestion_pipeline/; https://docs.airbyte.com/platform/using-airbyte/core-concepts/sync-modes/incremental-append-deduped; https://aws.amazon.com/blogs/machine-learning/introducing-document-level-sync-reports-enhanced-data-sync-visibility-in-amazon-q-business/; https://docs.aws.amazon.com/kendra/latest/dg/data-source-v2-confluence.html.
I found no AWS sample for a GitLab or Confluence sync into a classic KB.

### 1.6 DynamoDB as a per-document state store

- Price (us-east-1 examples on the pricing page): $0.625 per million write units (1 per 1 KB), $0.125 per million read units (1 per 4 KB, half for an eventually consistent read), PITR $0.20 per GB-month, storage $0.25 per GB-month after 25 GB. eu-west-1 figures are not on the page `[VERIFY]`.
  https://aws.amazon.com/dynamodb/pricing/on-demand/
- At 10,000 items of about 300 bytes: 3 MB of data. Reading all of it is about 3 query pages. A first sync writes 10,000 to 20,000 items: about $0.01. Steady state costs less than $0.001 a run. Money does not decide this.
- Conditional writes (`attribute_not_exists`, equality on a version) are atomic per item. One item cannot hold the S3 objects, so a document write is 2 PUTs plus 1 item write: still no atomic unit. A "pending then done" item order is needed. That is the claim's in-flight list again, but per document.
- Item limit 400 KB (quotas page) `[VERIFY]`, so a per-scope item with all documents does not scale. 1 item per document does.
- What it removes: the need for a scope claim, if each write is fenced by an item condition. It does not fence the S3 PUT itself.
- What it adds: a second copy of the truth. If an S3 object is deleted by hand, lost in a bucket restore or removed by a lifecycle rule, the item still says "written". Only an S3 listing finds that. LangChain's note above is the same problem.
- Prior art for removal: DynamoDB TTL cannot be an expiry for locks (D-28 note in `requirements.md`). It is fine for cleaning old failure items.

## 2. Candidate designs

Shared assumptions for all 4:
- The owner's fixed parts stay: 2 machines, SQS, the DynamoDB source lock with owner check before each write batch (RQ-75), Map with bounded calls, S3 corpus with metadata files, KB ingestion jobs, per-worker pacing, deletion of a removed scope by prefix.
- Writes are idempotent: the bytes of a document are a pure function of the source version (RQ-19). 2 writers of the same version write equal bytes.
- Write order for a document: body, then metadata file. The metadata file is the "commit" of the pair. Delete order: body, then metadata file.
- No index job runs during an import (RQ-70). So a half-written pair is never indexed by the same run.
- Size assumption for counts: 10,000 documents = 6,000 GitLab `.md` files in 960 projects + 4,000 Confluence pages in 127 spaces. That is 20,000 S3 objects. Counts are my estimates. `[VERIFY]` on dev.

### Design A: reconcile against the bucket (S3 is the state; DynamoDB only for scope items and sparse counters)

State, and where it lives:
- Per document: the S3 object pair. No state file.
  - Confluence: the metadata file is the record. It already holds `version`, `title`, `url`, `deprecated`, `modified_at`, `space`, `page_id`. All come from the listing and the labels call, no body needed. So the sync builds the expected bytes, takes MD5, and compares with the ETag in the listing. Equal: unchanged. This also catches a label flip, a title change and a version change in 1 compare.
  - GitLab: the metadata file depends on the body (title, front matter, identifiers), so the sync cannot rebuild it from the tree. It stores the blob id as user metadata `x-amz-meta-src` on the metadata object, written in the same PUT. A `HEAD` returns it. (Option: a `blob` key inside the file; costs bytes of the 921-byte budget. User metadata costs none.)
- Per scope: 1 DynamoDB item `scope#<source>#<scope>` in the existing control table: GitLab cursor `{branch, sha}`; resume fields `{target, pageToken, lastPath}`; `lease {owner, until}`; `unreadable {reason, since, lastGoodSync}`. Confluence needs no cursor.
- Per failing or held-back document: 1 sparse item `fail#<source>#<scope>#<doc key>` with `{version, count, lastRun, reason, held}`. A few items, not 10,000. Optional DynamoDB TTL for tidy-up only.
- Source lock and Last complete sync: unchanged.

Per run, GitLab (per project):
1. Read the scope item. Call project and branch HEAD (2 calls, RQ-13).
2. HEAD sha equals cursor: done. 0 S3 calls, 0 DynamoDB writes.
3. Else take the scope lease (conditional put). Run `compare` from the cursor with `straight=true`. Not usable (no cursor, branch changed, 404, `compare_timeout`, more than 500 paths): walk the tree.
4. Compare path: for each changed `.md` path, fetch, render, and `HEAD` the stored pair. Same bytes: skip. Else PUT body (conditional), then PUT metadata with `src`. `deleted_file` and the old side of a rename: delete body then metadata.
5. Tree walk: list the scope prefix in S3 once (ETags). For each tree entry, `HEAD` the stored metadata object if the key exists, and compare `src` with the blob id. Missing or different: fetch and write. S3 keys not in the tree: delete.
6. When every document is written, held back (item exists with the same version) or counted: move the cursor to the target SHA, clear the lease.

Per run, Confluence (per space):
1. List current pages with limit 250 (about 1 call per 250 pages). Read the deprecated label set (RQ-31).
2. List S3 under `confluence/<space>/` once (ETags).
3. For each page: build the expected metadata, MD5, compare with the listed ETag. Equal: skip. Different: fetch the body, render, compare its MD5 with the listed body ETag, PUT the body only if different, then PUT the metadata.
4. Keys in S3 not in the listing: delete (only after the listing finished without error, RQ-27).
5. Take the lease only when a write is needed.

Failed and held-back counting:
- A read that fails after retries: `UpdateItem` on the document's item, `count + 1`, only once per run (condition `lastRun <> :run`). At count 3 the item gets `held: true` with a reason, and the document no longer blocks the source (DQ-8 option C). The run is `partial`.
- A hold for size, UTF-8 or metadata budget: item with the source version. The sync skips the fetch while the listing version equals the item version (RQ-35). A new version resets it.
- A held-back newer version with an old stored pair: rewrite the old metadata with `deprecated: true` (RQ-32). The gate compares the expected bytes, so it writes once.
- A document that disappears from the listing: its item is deleted in the end-of-listing sweep.

Resume after a 15-minute call:
- GitLab compare: the next call repeats the compare (1 call) and re-checks each path with `HEAD`. A path already written has the new `src` and is skipped. No saved listing, no "compare becomes a walk" rule (RQ-62 goes).
- GitLab walk: store `target` (commit), `pageToken` (keyset) and `lastPath` in the scope item. The next call continues the tree at `pageToken` and the S3 listing at `start-after=lastPath`. If tree order is not byte order of paths `[VERIFY]`, fall back to a full in-memory tree set per call: 100,000 entries is about 10 MB and about 1,000 calls (5 minutes at 200 a minute).
- Confluence: the next call lists again (about 40 calls per 10,000 pages) and skips what is current. Safe because the gate is the stored state.
- An interrupted pair: body written, metadata missing or old. The next call sees a metadata mismatch and writes again. No repair step.

Handling of requirement cases 2.2 to 2.3:

| Case | Behaviour |
|---|---|
| Rename (GitLab) | Compare: delete old path, write new path. Walk: old key is not in the tree so it is deleted; new key is missing so it is written. Same path logic, no special code. |
| Delete | Compare `deleted_file`, tree miss, or a Confluence page missing from a complete listing: delete body then metadata. Done even when the scope is incomplete (RQ-25). |
| Page moved between spaces (RQ-17) | The old space's listing no longer has it, so its pair is deleted. The new space writes the new key. No cross-scope logic. |
| Label flip (Confluence) | Expected metadata differs from the stored ETag, so only the metadata file is rewritten. KB re-embedding is skipped by the metadata-only optimization (documented, `[VERIFY]` live). |
| Failed or paused listing | A delete needs a finished listing. A failed page ends the scope as `unreadable` in the scope item. The cursor and all pairs stay. |
| Unread document | Count +1 per run in its item. The cursor stays. At 3 it is held back. |
| Held back | Sparse item with the version, see above. |
| Torn pair (RQ-54, RQ-55) | Body then metadata, so a missing or old metadata file marks the pair as not done. The next call repairs it as a normal change. A new-document orphan metadata file or a body without metadata is deleted or completed by the same reconcile. |
| 2 writers (RQ-56) | The scope lease (conditional put, `until` = Lambda time left + 60 s; a Lambda cannot outlive its timeout) plus the source lock owner check. Every PUT is conditional (`If-None-Match: *` to create, `If-Match` to replace), so 1 object never takes a lost update. S3 conditions do not order versions: the lease and the lock do that. |
| Unrepaired scope (RQ-42) | A call that dies leaves a lease past its `until`. The next call treats the scope as dirty and reconciles it first. A scope that ends `unreadable` while dirty returns `unsafe`, so no index request goes out. About 20 lines, no in-flight key list. |
| Removed scope (RQ-40, RQ-41) | The sweep lists `gitlab/` and `confluence/` once (20,000 objects is 20 calls) and deletes every key not under an allowlisted `<scope>/` prefix. Never runs with an empty allowlist (RQ-2). Scope items and sparse items for the scope are deleted. No claims, no state-file listing, no `cursor_fields` per source (RQ-109 goes). |

Source and S3 request counts at 10,000 documents (my estimates):

| Situation | Source calls | S3 requests | DynamoDB |
|---|---|---|---|
| Nothing changed | GitLab 1,920 (2 per project). Confluence about 140 list + 127 to 254 label calls. | 0 for GitLab. Confluence about 130 `LIST` (1 per space). 0 `HEAD`, 0 `PUT`. | 1 `Query` per source for scope items. 0 writes. |
| 1% changed (60 GitLab files in about 50 projects, 40 Confluence pages) | As above + 50 compares + 100 body fetches. | About 100 `HEAD` + 200 `PUT` + 20 `DELETE` at most. | About 150 writes. |
| First sync | GitLab about 3,000 list calls + 6,000 fetches. Confluence about 400 list/label calls + 4,000 fetches. | About 1,100 `LIST` + 20,000 `PUT`. Up to 6,000 `HEAD` if a tree walk checks every key (can skip: list first, then `HEAD` only keys that exist). | About 3,000 writes. |
| Today (RQ-57, state and claim) | Same as A. | At least 3 per scope per run (read state, claim, release) = about 3,300 in steady state, more for each save every 25 documents. `[VERIFY]` against `checkpoint_store.py`. | Same. |

Money per run: well under $0.15 even for a first sync. Time: 10,000 `HEAD` at 32 parallel and about 15 ms is about 5 seconds `[VERIFY]`.

Code size against today: the TypeScript port has about 1,600 lines in state, claim, repair, listing continuation and cleanup (`engine-state` 420, `engine-run` 372, `checkpoint-claim` 194, `import-worker` 139, `checkpoint-store` 82, `cleanup-removed-content` 119 + 112, parts of both adapters). I estimate A at 350 to 500 lines: planner 150, S3 reader and writer 100, scope and failure items 120, listing resume 60. That is a cut of about 70%. Estimate only.

Risks:
1. The Confluence trick needs ETag = MD5. It breaks if the bucket moves to SSE-KMS or a body goes by multipart (more than 1 MB cap makes this unlikely). Mitigation: an architecture test on the bucket encryption, and a startup self-check (PUT, compare ETag with MD5). Fallback: send `x-amz-checksum-sha256` on PUT and read it with `HEAD` (1 call per document).
2. The metadata file must be a pure, deterministic function of the listing (RQ-19). A field that changes without a source change (today's GitLab `commit` is "the commit read at") would cause rewrites. For Confluence nothing like this exists. For GitLab `commit` is only written when the file is written, so it does not churn.
3. Confluence `parentId`: RQ-16 refetches on a parent change. If the parent is in neither the body nor the metadata, a parent change changes no output and the refetch is not needed. `[VERIFY]` why RQ-16 lists it.
4. Tree order and keyset on a recursive tree `[VERIFY]`. The fallback costs memory and time only.
5. KB behaviour on identical rewrites is unknown. A never rewrites identical bytes, so it does not depend on it.
6. A metadata-only change needs the conditions of the optimization (no custom transformation Lambda). We have none today.
7. Orphan metadata file with no body (after a crash in a delete): `[VERIFY]` that the KB ignores it.
8. Lease clock: `until` uses Lambda time plus 60 s. The DynamoDB condition uses the caller's clock. Skew over 60 s is unlikely and would at worst allow a rare double write of equal bytes.

### Design B: the same, with no DynamoDB state (pure S3)

How it differs from A:
- The scope item becomes the S3 object `ingestion-state/<source>/<scope>.json` (cursor, resume fields, unreadable record). Written by `If-Match` PUT.
- Failure and held-back records become small objects `ingestion-state/<source>/fail/<scope>/<doc key>.json`. Lifecycle rules can expire old ones. Counting is read, add 1, write (safe under the scope lease because 1 writer owns the scope).
- The lease becomes an S3 conditional create (`If-None-Match: *`) plus a takeover with `If-Match` after expiry. This is a small claim (about 60 lines), without the in-flight key list or repair.
- The registry of scopes for cleanup comes from the S3 sweep, as in A.

Everything else (reconcile, resume, cases, request counts) is the same as A. Extra S3 requests: a few hundred `LIST` for the sparse prefix and 1 `GET` per scope for the cursor (about 1,100 `GET` a run, about $0.0004).
Code size: about 500 to 650 lines (A plus about 150).
Risks: S3 has no atomic increment, so a counter relies on the lease. Lease logic lives in S3 again, which is where today's complexity started. The importer's IAM keeps the current S3-only grant (RQ-106), which is a plus.
Choose B only if the owner wants no importer access to DynamoDB state beyond the source lock.

### Design C: 1 DynamoDB item per document

State: S3 holds the pairs. DynamoDB holds 1 item per document: `{pk: scope, sk: doc key, version, bodySha, metaSha, status: pending|written|held|failed, count, reason}`.

Per run:
- GitLab: same cursor and compare. Items replace `HEAD`: the gate is `bodySha` and `metaSha` in the item.
- Confluence: 1 `Query` per space (4,000 items is about 1 MB: 127 queries plus a few extra pages), compare the listing with items, no S3 reads.
- Write: item `pending(version)`, PUT body, PUT metadata, item `written`. A crash leaves `pending`, which the next run redoes. Item conditions fence stale writers for the item but not for the PUT.
- Removal: items not in the listing: delete S3 pair, then delete the item.
- Held-back and counters: in the same item (`count` with `ADD`).
- Resume: the listing (Confluence) or tree page token (GitLab) is re-read. Items are the progress record.

Counts at 10,000 documents: steady state about 130 `Query` calls (about 4 MB read, about 500 read units, under $0.0001), 0 S3 requests. First sync: 20,000 item writes and 20,000 `PUT`. Cost under $0.02 for DynamoDB.
Code size: about 450 to 600 lines (reconcile 150, item store 120, pending order 60, S3 writer 60, sweep 60, listing resume 60).
Risks:
1. 2 sources of truth. A hand-deleted, lifecycle-expired or restored S3 object stays "written" in the item. Nothing heals it until the source version changes. Only an S3 listing can find it, which turns C into A.
2. The removal of a scope must clean 2 stores (S3 prefix and a `Query` + batch delete of items).
3. The `pending` marker is the old in-flight list in another place.
4. The item gate does not see a metadata file rewritten by something else.
Gains: one `Query` shows every document and held-back reason for ops and dashboards; atomic counters; no HEAD or LIST at all.

### Design D: cursors only, no per-document state (DQ-3 option B), plus a rare full reconcile

How it works:
- GitLab: cursor `{sha}` per scope; compare gives changed paths; each changed document is written through a `HEAD` ETag gate; deleted and renamed paths are deleted. A tree walk only when no cursor.
- Confluence: cursor = the newest `version.createdAt` seen. Read pages with `sort=-modified-date` and stop at the first page not newer than the cursor (1 call for an unchanged space). A separate full listing finds removals. Label flips need the label calls anyway.
- A full reconcile (the same listing and delete rules as A) runs on a slower schedule or when a scope is flagged.

State: a cursor per scope only (DynamoDB or S3). No per-document state, no HEAD marker.

Why it falls short:
1. A cursor cannot see what is missing. If an object is lost, or a document fails once and the cursor moves, nothing finds it until a full reconcile. Airbyte's own page warns of this ("changes that don't update the cursor field may be missed").
2. Confluence deletions and label flips are invisible to `sort=-modified-date` (no version bump, `[VERIFY]`), so the full listing is needed in every run. Then the early stop saves only about 1 call per space, because the listing is about 40 calls per 10,000 pages.
3. Held-back and failure counting still needs sparse items.
4. 2 code paths (delta and full) instead of 1. The full path is the same as A, so D contains A.
Code size: about 300 lines for the delta path, plus A for the full path. Not smaller than A overall.
Risks: silent drift between full reconciles; harder tests (RQ-114).

### Cross-check on the 4 designs

| Question | A | B | C | D |
|---|---|---|---|---|
| Heals a lost or edited object by itself | Yes | Yes | No | Only at full reconcile |
| Needs a claim or repair | Lease only | Small S3 lease | Pending marker | Lease |
| State stores | S3 + few DynamoDB items | S3 only | S3 + DynamoDB per document | cursor + S3 |
| Steady-state S3 calls (10,000 docs) | about 130 | about 1,300 | 0 | about 130 |
| Code vs today (1,600 lines) | -70% (est.) | -60% (est.) | -65% (est.) | -75%, but with A's full path inside |
| Ops can list held-back documents | `Query` on sparse items | `LIST` on prefix | `Query` | sparse items |
| New AWS service | None | None | None | None |

## 3. Recommendation

Choose design A.

Reasons:
1. The S3 bucket is the only thing the KB reads. A design whose state is the bucket cannot disagree with the KB. C and LangChain's RecordManager can.
2. Each document converges on its own (write body, then metadata, conditional PUTs, idempotent bytes). That removes the 3 most complex parts: claim with in-flight keys (RQ-57), repair (RQ-55) and the saved listing (RQ-61, RQ-62). A keeps one small lease and a dirty flag for RQ-42.
3. Confluence needs no stored version. The listing and the label set rebuild the metadata file, and the listed ETag settles the compare. Label flips, title changes and version changes use 1 rule.
4. GitLab needs 1 value per document (the blob id), read only on a tree walk, with a cursor for the 2-call fast path (RQ-13) kept.
5. Sparse DynamoDB items fit counters (atomic `ADD`, once per run) and held-back records (version in the item). Counters in S3 need read-modify-write and a lease.
6. Request count and cost are small. 10,000 `HEAD` is $0.004. No new AWS service.
7. It matches how Q Business and the Bedrock S3 sync work: compare against the destination.

Owner decisions that A needs:
- Where the GitLab blob id lives: user metadata on the metadata object (no byte budget) or a `blob` key in the file (costs about 60 bytes). Recommend user metadata.
- Keep RQ-42 (no index with a dirty scope) through the dirty flag, or relax it to a recorded risk. A keeps it at about 20 lines.
- Pin the corpus bucket to SSE-S3 with an architecture test, or switch to the SHA-256 checksum header plus `HEAD`.
- RQ-47 (extra metadata keys) can stay. A does not need `commit` to go.

What would change the recommendation:
- To B: the owner will not let the importer touch DynamoDB beyond the source lock, or wants the importer IAM to stay S3-only.
- To C: ops want per-document queries and audit as a product need, and the owner accepts a nightly S3-versus-item check to heal drift. Then the check is design A's reconcile, so A is the cheaper start.
- To D plus A: a live test shows listing a scope costs too much time (for example a space over 100,000 pages), or GitLab ETag support (conditional requests) makes unchanged projects free.
- To HEAD with SHA-256 for Confluence: the bucket moves to SSE-KMS, or a body can exceed one PUT.
- Away from the ETag trick for Confluence: the live test shows that the listing lacks `version` or `webui`, or that title or `parentId` changes are not in the listing.
- Toward a Confluence early stop (`sort=-modified-date`): the test shows a label change moves `modified-date` and deletions appear as trashed pages in a `status=trashed` list. Even then the full listing is only about 40 calls per 10,000 pages.
- Toward custom data source or direct ingestion (DQ-2): outside this research.

## 4. Open questions for a live test on dev

KB (use `GetIngestionJob` statistics after each step):
1. Re-upload a body with identical bytes. Does the job show `numberOfModifiedDocumentsIndexed` more than 0, or `numberOfDocumentsSkipped`? Same for an identical metadata file.
2. Change only the metadata file. Confirm the metadata-only optimization: `numberOfMetadataDocumentsModified` up, no new embedding call (check the model call count or cost).
3. Delete a body and keep its metadata file. Does the job ignore the orphan file, or fail?
4. Leave a body with no metadata file. Does a `notEquals deprecated true` filter return it?
5. Read the real per-file size limit on the Bedrock quotas page (RQ-34).

GitLab (1 test project, 1 live token):
6. Is tree `id` equal to `X-Gitlab-Blob-Id` of the same file?
7. Does the recursive tree come in byte order of path? Does `pagination=keyset` with `recursive=true` and `page_token` work? What is the largest `per_page`?
8. Does `ref=<commit sha>` work on the tree endpoint?
9. Compare with `straight=true`: rename, delete, binary file, and a change of more than 500 paths. What does `compare_timeout` look like?
10. Do responses carry `ETag`? Does `If-None-Match` give 304 on project, branch or compare calls?
11. What rate-limit headers does the company instance send? (RQ-69.)

Confluence (1 test space, labels on a page):
12. Does `GET /spaces/{id}/pages` (no `body-format`) return `version.number`, `version.createdAt` and `_links.webui`?
13. Does adding or removing a label change `version.number`, `version.createdAt` or the `-modified-date` order?
14. Does a title change, a move under another parent and a move to another space change the version and the listing? Does the page id stay?
15. A trashed page: gone from `status=current`? An archived page?
16. Do v2 responses carry `ETag`? Does `If-None-Match` work?
17. What is the real rate quota for an API-token client (RQ-69)?

S3:
18. Confirm ETag = MD5 for a 1 MB body PUT with SSE-S3 from the importer's SDK path (single PUT, no multipart).
19. Time 10,000 `HEAD` and 20,000 keys of `LIST` from a 512 MB Lambda with 32 parallel calls.
20. `If-Match` PUT on a versioned bucket: behaviour on 412, 404 and 409 with the SDK retry policy.
21. Does a conditional delete (`If-Match`) behave as the docs say on the corpus bucket?

Design details:
22. Why RQ-16 lists "parent" as a trigger. If nothing in the output depends on it, drop it.
23. Does a GitLab project path ever equal the prefix of another project path (the sweep relies on `<scope>/` with a trailing slash)?
