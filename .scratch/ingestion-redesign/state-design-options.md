# Sync state design: 3 options (neutral brief)

Context: `requirements.md` in this folder (RQ-1 to RQ-115). Fixed by the owner and not in question:
2 Step Functions machines (ImportSource: a Distributed Map with 1 child per GitLab project or Confluence
space, bounded Lambda calls under 15 minutes that return `more`, `retry` or `complete`; IndexSource: starts
and polls 1 KB ingestion job), an SQS handoff, a DynamoDB source lock (1 import per source at a time; no KB
job runs while an import holds it), S3 corpus objects (a body and a `.metadata.json` file per document) read
by a Bedrock KB S3 data source, per-worker rate pacing, removed projects or spaces deleted by S3 prefix, a
document that fails to read in 3 runs in a row is held back. Greenfield: no migration.

Facts:
- The corpus bucket uses SSE-S3, so a single-PUT object's ETag is the MD5 of its bytes. `ListObjectsV2`
  returns key, ETag, size and LastModified, not user metadata and not checksum values.
- S3 cannot write 2 objects as 1 atomic step. A crash between the body and its metadata file leaves a
  mismatched pair.
- Bedrock KB sync is incremental; how it detects a change is not documented. A metadata-only change skips
  re-embedding (documented, with conditions).
- GitLab: the compare API between 2 commits lists changed paths (with a size limit, then a full tree walk);
  the tree listing gives a blob id per file; keyset pagination with `page_token`. GitLab metadata files hold
  values parsed from the file body (front-matter dates, identifiers), so the metadata cannot be predicted
  without the body.
- Confluence v2: the page listing gives page id, title, version number (whether it gives the URL and the
  version time needs a live check); labels come from a separate listing; no modified-since filter.
- The current listing at company size: up to about 960 GitLab projects; the largest scope may hold thousands
  of documents. A state file is about 400 bytes per document.

## Option X: state file with a staged batch
1 JSON state file per project or space in S3: change cursor, each document's source version, body hash and
metadata hash, held-back records, failure counts, and the saved source listing for resume. Writes to the state
file are conditional (ETag) and carry an invocation owner with an expiry past the call's maximum lifetime.
Before a batch writes to the corpus, its new bytes are staged outside the indexed prefixes, and the state file
records a pending batch (operation id, keys, intended hashes, staged location). After the corpus writes, 1
state write records the new versions and clears the pending batch. Recovery after a crash finishes a pending
batch from the staged bytes, comparing actual object ETags first, with no source read and no deletes. A
checkpoint every 25 documents. Per changed batch: 1 staged write per changed object, the corpus writes, 2
state writes; per call: 1 state read (the file grows with the scope).

## Option Y: the bucket is the state
No state file. The stored body and metadata file are the per-document state, compared by ETag (MD5 of the
bytes the importer would write). GitLab keeps a commit cursor (unchanged project: 2 API calls); on a full tree
walk it reads each stored blob id from the metadata object's user metadata with 1 HEAD request per document.
Confluence rebuilds the expected metadata file from the page and label listings and compares its MD5 with the
listed ETag, fetching bodies only where it differs (needs the listing to supply every metadata field). Writes
are conditional (`If-None-Match` for new, `If-Match` for changed). DynamoDB holds a lease per project or
space, a per-scope dirty flag (set before writes, cleared after) and sparse failure-counter items (counted
once per run). A dirty scope blocks indexing until a later call refetches and rewrites its documents, so a
crash while the source is down keeps indexing blocked until the source answers. Resume uses GitLab
`page_token` with S3 `start-after`; Confluence lists again on every call. 3 behaviours need a live test
first: the Confluence listing fields, GitLab tree order against S3 key order, and KB behaviour on a
mismatched pair.

## Option Z: state file, no staging
As option X, but without staged bytes: the state file lists the in-flight keys of the current batch. After a
crash the in-flight documents are refetched from the source and rewritten. Indexing stays blocked until that
refetch succeeds, so a crash while the source is down keeps indexing blocked until the source answers.
